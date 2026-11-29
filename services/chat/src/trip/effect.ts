import { isDeepStrictEqual } from 'node:util';
import type { BaseMessage } from '@langchain/core/messages';
import type { StatusPhase } from '@autix/contracts';
import type { Effect, EditTarget } from './commands.js';
import { copy } from './copy.js';
import { dayText, mergeStays, overviewLine, parseDraft, settledDraft, splice, type PlanDay } from './itinerary.js';
import type { TripLlm } from './llm.js';
import { groundResults } from './results.js';
import type { TripState } from './state.js';
import { MAX_STORED_RESULTS, USE_STAY, WRITE_DAY, type EditCall, type LoopEvent } from './tool-loop.js';

/** What a turn streams while an effect runs. */
export type EffectEvent =
  | { type: 'status'; phase: StatusPhase }
  /** Chat bubble text: an answer or a revise summary. */
  | { type: 'text'; delta: string }
  /** The settled itinerary while it is written. */
  | { type: 'draft'; state: TripState };

export type EffectObservation = LoopEvent | { type: 'grounding'; kept: number; dropped: number };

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
  const drafting = effect.type === 'itinerary' ? new Drafting(llm, next.locale, signal) : null;
  if (drafting) yield { type: 'draft', state: { ...next, ...drafting.shown } };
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
      case 'tool_results':
        next.toolResults = event.results.slice(-MAX_STORED_RESULTS);
        break;
      case 'show_results': {
        const group = groundResults(event.input, event.results);
        observe?.({ type: 'grounding', kept: group.items.length, dropped: event.input.items.length - group.items.length });
        if (effect.type !== 'answer' && group.panel === 'hotels')
          next.stays = mergeStays(next.stays, group, new Set(next.days.flatMap((d) => d.stayRef ?? [])));
        else if (group.items.length) next.results.push(group);
        break;
      }
      case 'edit':
        event.reply = edits.apply(event.call);
        break;
    }
    const written = drafting?.progress(text, next.stays);
    if (written) yield { type: 'draft', state: { ...next, ...written } };
  }
  if (drafting) {
    if (!text.trim()) throw new Error('Empty itinerary');
    yield { type: 'status', phase: 'organizing' };
    Object.assign(next, await drafting.finish(text, next.stays));
    return copy(next.locale).draftReady(overviewLine(next.preamble));
  }
  if (effect.type === 'answer') return text || null;
  if (edits.days.size || edits.preamble !== undefined) yield { type: 'status', phase: 'organizing' };
  const rewritten = await Promise.all(
    [...edits.days].map(async ([i, day]) => [i, { ...day, stops: await llm.extractStops(day, next.locale, signal) }] as const),
  );
  if (edits.preamble !== undefined) Object.assign(next, await llm.extractBrief(edits.preamble, next.locale, signal));
  const spliced = splice(next, { days: new Map(rewritten), preamble: edits.preamble, nights: edits.nights });
  next.preamble = spliced.preamble;
  next.days = spliced.days;
  return text || null;
}

type Brief = Pick<TripState, 'tip' | 'todos'>;
type Written = Pick<TripState, 'preamble' | 'days' | 'footer'> & Brief;
type Extraction<T> = {
  promise: Promise<T>;
  result: { status: 'pending' } | { status: 'done'; value: T } | { status: 'failed'; error: unknown };
};

function extraction<T>(cache: Map<string, Extraction<T>>, key: string, start: () => Promise<T>): Extraction<T> {
  const cached = cache.get(key);
  if (cached) return cached;
  const entry: Extraction<T> = { promise: start(), result: { status: 'pending' } };
  // A withdrawn input may never be awaited by finish.
  void entry.promise.then(
    value => { entry.result = { status: 'done', value }; },
    (error: unknown) => { entry.result = { status: 'failed', error }; },
  );
  cache.set(key, entry);
  return entry;
}

class Drafting {
  private readonly briefs = new Map<string, Extraction<Brief>>();
  private readonly stops = new Map<string, Extraction<PlanDay['stops']>>();
  private lines = '';
  private stays: TripState['stays'] = null;
  private settled: ReturnType<typeof settledDraft> = { preamble: null, days: [] };
  private hadText = false;
  shown: Written = { preamble: null, tip: null, todos: [], days: [], footer: '' };

  constructor(private readonly llm: TripLlm, private readonly locale: TripState['locale'], private readonly signal: AbortSignal) {}

  private brief(preamble: string) {
    return extraction(this.briefs, preamble, () => this.llm.extractBrief(preamble, this.locale, this.signal));
  }

  private dayStops(day: Omit<PlanDay, 'stops'>) {
    return extraction(this.stops, dayText(day), () => this.llm.extractStops(day, this.locale, this.signal));
  }

  progress(text: string, stays: TripState['stays']): Written | null {
    const withdrawn = this.hadText && !text;
    this.hadText = Boolean(text);
    const lines = text.slice(0, text.lastIndexOf('\n') + 1);
    if (lines !== this.lines || stays !== this.stays) {
      this.lines = lines;
      this.stays = stays;
      this.settled = settledDraft(lines, stays);
    }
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

  async finish(text: string, stays: TripState['stays']): Promise<Written> {
    const draft = parseDraft(text, stays);
    const [brief, days] = await Promise.all([
      this.brief(draft.preamble).promise,
      Promise.all(draft.days.map(async day => ({ ...day, stops: await this.dayStops(day).promise }))),
    ]);
    return { ...draft, ...brief, days };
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
  ) {}

  apply(call: EditCall): string {
    if (call.name === WRITE_DAY) return this.writeDay(call.args.day, call.args.markdown);
    if (call.name === USE_STAY) return this.useStay(call.args.hotelId, call.args.days);
    this.preamble = call.args.markdown.trim();
    return 'ok';
  }

  private writeDay(day: number, markdown: string): string {
    const i = day - 1;
    if (!this.target.days.includes(i)) return `Day ${day} is not part of this edit. Only rewrite day ${listed(this.target.days)}.`;
    const draft = parseDraft(markdown, this.state.stays);
    const [parsed] = draft.days;
    if (draft.days.length !== 1 || !parsed) return 'Write exactly one day, starting with its "Day N | …" header line.';
    this.days.set(i, { title: parsed.title, body: parsed.body });
    if (parsed.stayRef && this.target.nights.includes(i)) this.nights.set(i, parsed.stayRef);
    return 'ok';
  }

  private useStay(hotelId: string, days: number[]): string {
    const stay = this.state.stays?.items.find((h) => h.id === hotelId);
    if (!stay) return `Hotel ${hotelId} is not among the hotels you showed. Show it with show_results first.`;
    const outside = days.filter((d) => !this.target.nights.includes(d - 1));
    if (outside.length) return `The nights after day ${outside.join(', ')} are not part of this edit. Only change the nights after day ${listed(this.target.nights)}.`;
    for (const d of days) this.nights.set(d - 1, stay.ref);
    return 'ok';
  }
}

const listed = (indices: number[]) => (indices.length ? indices.map((i) => i + 1).join(', ') : '(none)');
