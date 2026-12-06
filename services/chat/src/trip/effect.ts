import { isDeepStrictEqual } from 'node:util';
import type { BaseMessage } from '@langchain/core/messages';
import type { ResultGroup, StatusPhase } from '@autix/contracts';
import type { Effect, EditTarget } from './commands.js';
import { findClosedPlacesInDay, findClosedStops, loadLibrary, shiftIsoDate, type ClosedStopViolation } from '../knowledge/index.js';
import { copy } from './copy.js';
import { STAY_LINE, type Draft, stripStaysLine, dayText, mergeStays, overviewLine, parseDraft, settledDraft, splice, type PlanDay } from './itinerary.js';
import { allowedStayRefs, assignLodging, recordHotelSearch, syncLodgingRefs, type Lodging } from './lodging.js';
import type { TripLlm } from './llm.js';
import { groundResults } from './results.js';
import type { TripState } from './state.js';
import { MAX_STORED_RESULTS, USE_STAY, WRITE_DAY, type EditCall, type LoopEvent } from './tool-loop.js';

const wiki = loadLibrary();

/** What a turn streams while an effect runs. */
export type EffectEvent =
  | { type: 'status'; phase: StatusPhase }
  /** Chat bubble text: an answer or a revise summary. */
  | { type: 'text'; delta: string }
  /** The settled itinerary while it is written. */
  | { type: 'draft'; state: TripState };

export type EffectObservation =
  | LoopEvent
  | { type: 'grounding'; kept: number; dropped: number }
  | { type: 'closure_repair'; violations: ClosedStopViolation[] };

/**
 * The one fold from LLM events to state, shared by TurnService and the eval harness.
 * Mutates `input.state` (the reducer's output, owned by this turn) and returns the chat reply, or null when
 * the model wrote none. A failure throws before anything half-applied matters: the caller keeps the old state.
 * `observe` sees every raw loop event and the counts from grounding (the eval harness records tool calls with it).
 */
export async function* runEffect(
  llm: TripLlm,
  effect: Exclude<Effect, null>,
  input: { text: string | null; state: TripState; history: BaseMessage[] },
  signal: AbortSignal,
  observe?: (event: EffectObservation) => void,
): AsyncGenerator<EffectEvent, string | null> {
  const next = input.state;
  const target = effect.type === 'revise' ? effect.target : undefined;
  const edits = new Edits(next, target ?? { days: [], nights: [] });
  const drafting = effect.type === 'itinerary' ? new Drafting(llm, next, signal) : null;
  if (drafting) {
    next.lodging = null;
    yield { type: 'draft', state: { ...next, ...drafting.shown } };
  }
  let text = '';
  for await (const event of llm.respond(effect.type, { ...input, target }, signal)) {
    signal.throwIfAborted();
    observe?.(event);
    switch (event.type) {
      case 'tool_call':
        yield { type: 'status', phase: 'searching' };
        break;
      case 'text':
        if (!event.delta) break;
        if (!text) yield { type: 'status', phase: 'writing' };
        text += event.delta;
        if (!drafting) yield { type: 'text', delta: event.delta };
        break;
      case 'discard_text':
        // Narration before a tool call; the client drops what it streamed when a search starts.
        text = '';
        yield { type: 'status', phase: 'searching' };
        break;
      case 'wiki_read':
      case 'rounds_exhausted':
        break;
      case 'lodging':
        drafting?.recordSearch(event);
        break;
      case 'tool_results':
        next.toolResults = event.results.slice(-MAX_STORED_RESULTS);
        break;
      case 'show_results': {
        const trackHotels = effect.type !== 'answer' && event.input.panel === 'hotels';
        const sources = trackHotels ? new Map<string, string>() : undefined;
        const group = groundResults(event.input, event.results, sources);
        observe?.({ type: 'grounding', kept: group.items.length, dropped: event.input.items.length - group.items.length });
        if (trackHotels && sources) mergeHotelGroup(next, group, sources, event.results);
        else if (group.items.length) next.results.push(group);
        break;
      }
      case 'edit':
        event.reply = edits.apply(event.call);
        break;
    }
    const written = drafting?.progress(text);
    if (written) yield { type: 'draft', state: { ...next, ...written } };
  }
  if (drafting) {
    if (!text.trim()) throw new Error('Empty itinerary');
    yield { type: 'status', phase: 'organizing' };
    Object.assign(next, await drafting.finish(text));
    const violations = findClosedStops(next.days, next.requirements.departureDate, wiki);
    if (violations.length) {
      observe?.({ type: 'closure_repair', violations });
      const target = { days: [...new Set(violations.map(v => v.dayIndex))], nights: [] };
      const repairPrompt = [
        'Replace these closed stops with open wiki sights. Call write_day for each affected day and preserve the rest of the itinerary.',
        ...violations.map(v => `Day ${v.dayIndex + 1} (${v.date}): ${v.placeTitle} is closed.`),
      ].join('\n');
      const repairEdits = new Edits(next, target, false);
      for await (const event of llm.respond('revise', { text: repairPrompt, state: next, history: [], target }, signal)) {
        signal.throwIfAborted();
        if (event.type === 'text' || event.type === 'discard_text') continue;
        observe?.(event);
        if (event.type === 'tool_call') yield { type: 'status', phase: 'searching' };
        if (event.type === 'edit') event.reply = repairEdits.apply(event.call);
      }
      if (repairEdits.days.size || repairEdits.preamble !== undefined) {
        yield { type: 'status', phase: 'organizing' };
        await applyEdits(llm, next, repairEdits, signal);
        yield { type: 'draft', state: { ...next } };
      }
    }
    const c = copy(next.locale);
    const summary = [
      next.lodging && c.staysLine(next.lodging, {
        departureDate: next.requirements.departureDate,
        returnDate: next.requirements.returnDate,
        days: next.days,
      }),
      overviewLine(next.preamble),
    ].filter(Boolean).join('\n\n');
    return c.draftReady(summary);
  }
  if (effect.type === 'answer') return text || null;
  if (edits.days.size || edits.preamble !== undefined) yield { type: 'status', phase: 'organizing' };
  await applyEdits(llm, next, edits, signal);
  return text || null;
}

async function applyEdits(llm: TripLlm, next: TripState, edits: Edits, signal: AbortSignal) {
  const [rewritten, brief] = await Promise.all([
    Promise.all([...edits.days].map(async ([i, day]) => [i, { ...day, stops: await llm.extractStops(day, next.locale, signal) }] as const)),
    edits.preamble !== undefined ? llm.extractBrief(edits.preamble, next.locale, signal) : Promise.resolve(null),
  ]);
  if (brief) Object.assign(next, brief);
  Object.assign(next, splice(next, { days: new Map(rewritten), preamble: edits.preamble, nights: edits.nights }));
}

type Brief = Pick<TripState, 'tip' | 'todos'>;
type Written = Pick<TripState, 'preamble' | 'days' | 'footer'> & Brief;
type Extraction<T> = {
  promise: Promise<T>;
  result: { status: 'pending' } | { status: 'done'; value: T } | { status: 'failed'; error: unknown };
};

function extraction<T>(cache: Map<string, Extraction<T>>, key: string, start: () => Promise<T>, onSettle?: () => void): Extraction<T> {
  const cached = cache.get(key);
  if (cached) return cached;
  const entry: Extraction<T> = { promise: start(), result: { status: 'pending' } };
  // A withdrawn input may never be awaited by finish.
  void entry.promise.then(
    value => { entry.result = { status: 'done', value }; onSettle?.(); },
    (error: unknown) => { entry.result = { status: 'failed', error }; onSettle?.(); },
  );
  cache.set(key, entry);
  return entry;
}

function mergeHotelGroup(
  state: TripState,
  group: ResultGroup,
  sources: ReadonlyMap<string, string>,
  results: readonly { callId: string; args: unknown }[],
) {
  const added = new Map<string, string>();
  const merged = mergeStays(
    state.stays,
    group,
    new Set(state.days.flatMap((d) => d.stayRef ?? [])),
    (cardRef, stayRef) => added.set(cardRef, stayRef),
  );
  state.stays = merged;
  state.lodging = syncLodgingRefs(state.lodging, merged, added, sources, results);
}

class Drafting {
  private readonly briefs = new Map<string, Extraction<Brief>>();
  private readonly stops = new Map<string, Extraction<PlanDay['stops']>>();
  private lines = '';
  private stays: TripState['stays'] = null;
  private lodging: Lodging | null = null;
  private settled: ReturnType<typeof settledDraft> = { preamble: null, days: [] };
  private hadText = false;
  private version = 0;
  private lastCheckedVersion = -1;
  shown: Written = { preamble: null, tip: null, todos: [], days: [], footer: '' };

  constructor(private readonly llm: TripLlm, private readonly state: TripState, private readonly signal: AbortSignal) {}

  recordSearch({ args }: Extract<LoopEvent, { type: 'lodging' }>) {
    this.state.lodging = recordHotelSearch(this.state.lodging, args) ?? this.state.lodging;
  }

  private assignDays(days: Draft['days']): Draft['days'] {
    const { lodging, requirements } = this.state;
    if (!lodging) return days;
    const refs = assignLodging(lodging, requirements.departureDate, days.map(day => day.stayRef), requirements.returnDate);
    return days.map((day, i) => ({
      ...day, stayRef: refs[i], body: day.body.split('\n').filter(line => !STAY_LINE.test(line)).join('\n').trim(),
    }));
  }

  private brief(preamble: string) {
    return extraction(this.briefs, preamble, () => this.llm.extractBrief(preamble, this.state.locale, this.signal), () => { this.version++; });
  }

  private dayStops(day: Omit<PlanDay, 'stops'>) {
    return extraction(this.stops, dayText(day), () => this.llm.extractStops(day, this.state.locale, this.signal), () => { this.version++; });
  }

  progress(text: string): Written | null {
    const { stays, lodging } = this.state;
    const withdrawn = this.hadText && !text;
    this.hadText = Boolean(text);
    const lines = text.slice(0, text.lastIndexOf('\n') + 1);
    const inputChanged = lines !== this.lines || stays !== this.stays || lodging !== this.lodging;
    if (!withdrawn && !inputChanged && this.version === this.lastCheckedVersion) return null;
    if (inputChanged) {
      this.lines = lines;
      this.stays = stays;
      this.lodging = lodging;
      const draft = settledDraft(lines, stays);
      this.settled = { preamble: draft.preamble === null ? null : stripStaysLine(draft.preamble), days: this.assignDays(draft.days) };
    }
    this.lastCheckedVersion = this.version;
    const { preamble, days } = this.settled;
    const brief = preamble === null ? null : this.brief(preamble).result;
    if (brief?.status === 'failed') throw brief.error;
    const ready: PlanDay[] = [];
    for (const [index, day] of days.entries()) {
      const stops = this.dayStops(day).result;
      if (stops.status === 'failed') throw stops.error;
      if (stops.status === 'done' && ready.length === index) ready.push({ ...day, stops: stops.value });
    }
    const written: Written = brief?.status === 'done'
      ? { preamble, ...brief.value, days: ready, footer: '' }
      : { preamble: null, tip: null, todos: [], days: [], footer: '' };
    if (!withdrawn && isDeepStrictEqual(written, this.shown)) return null;
    this.shown = written;
    return written;
  }

  async finish(text: string): Promise<Written> {
    const draft = parseDraft(text, this.state.stays);
    const preamble = stripStaysLine(draft.preamble);
    const [brief, days] = await Promise.all([
      this.brief(preamble).promise,
      Promise.all(this.assignDays(draft.days).map(async day => ({ ...day, stops: await this.dayStops(day).promise }))),
    ]);
    return { preamble, footer: draft.footer, ...brief, days };
  }
}

/** Validates the model's draft edits against the target; a rejection tells the model what to fix. */
class Edits {
  readonly days = new Map<number, Pick<PlanDay, 'title' | 'body'>>();
  readonly nights = new Map<number, string>();
  preamble: string | undefined;

  constructor(
    private readonly state: TripState,
    private readonly target: EditTarget,
    private readonly allowPreamble = true,
  ) {}

  apply(call: EditCall): string {
    if (call.name === WRITE_DAY) return this.writeDay(call.args.day, call.args.markdown);
    if (call.name === USE_STAY) return this.useStay(call.args.hotelId, call.args.days);
    if (!this.allowPreamble) return `The overview is not part of this edit. Only rewrite day ${listed(this.target.days)}.`;
    this.preamble = stripStaysLine(call.args.markdown);
    return 'ok';
  }

  private writeDay(day: number, markdown: string): string {
    const i = day - 1;
    if (!this.target.days.includes(i)) return `Day ${day} is not part of this edit. Only rewrite day ${listed(this.target.days)}.`;
    const draft = parseDraft(markdown, this.state.stays);
    const [parsed] = draft.days;
    if (draft.days.length !== 1 || !parsed) return 'Write exactly one day, starting with its "Day N | …" header line.';
    const { departureDate } = this.state.requirements;
    if (departureDate) {
      const date = shiftIsoDate(departureDate, i);
      const hits = findClosedPlacesInDay(parsed.title, parsed.body, date, wiki);
      if (hits.length) return `Day ${day} (${date}): ${hits.map(hit => hit.placeTitle).join(', ')} closed. Replace with open wiki sights and call write_day again.`;
    }
    this.days.set(i, { title: parsed.title, body: parsed.body });
    if (parsed.stayRef && this.target.nights.includes(i)) this.nights.set(i, parsed.stayRef);
    return 'ok';
  }

  private useStay(hotelId: string, days: number[]): string {
    const stay = this.state.stays?.items.find((h) => h.id === hotelId);
    if (!stay) return `Hotel ${hotelId} is not among the hotels you showed. Show it with show_results first.`;
    const outside = days.filter((d) => !this.target.nights.includes(d - 1));
    if (outside.length) return `The nights after day ${outside.join(', ')} are not part of this edit. Only change the nights after day ${listed(this.target.nights)}.`;
    const mismatched = days.filter((d) => {
      const allowed = allowedStayRefs(this.state.lodging, this.state.requirements.departureDate, d - 1);
      return allowed !== null && !allowed.has(stay.ref);
    });
    if (mismatched.length) {
      return `Hotel ${hotelId} does not cover the nights after day ${mismatched.join(', ')}. Match each hotel to the nights of the city search it came from.`;
    }
    for (const d of days) this.nights.set(d - 1, stay.ref);
    return 'ok';
  }
}

const listed = (indices: number[]) => (indices.length ? indices.map((i) => i + 1).join(', ') : '(none)');
