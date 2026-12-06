import { readFileSync } from 'node:fs';
import { ResultGroupSchema } from '@autix/contracts';
import type { Effect } from './commands.js';
import { runEffect, type EffectObservation } from './effect.js';
import { parseDraft, renderPlan, type PlanDay } from './itinerary.js';
import type { LlmTask, RespondInput, TripLlm } from './llm.js';
import { initialState, type TripState } from './state.js';
import type { LoopEvent } from './tool-loop.js';

const fixture = (name: string) => readFileSync(new URL(`../../test/fixtures/drafts/${name}`, import.meta.url), 'utf8');
const kyoto = fixture('kyoto.en.md');
const stays = ResultGroupSchema.parse(JSON.parse(fixture('kyoto.stays.json')));
const signal = () => new AbortController().signal;

/** Plays back fixed loop events and records what the loop answered each edit with. */
function scripted(events: LoopEvent[]) {
  const replies: (string | undefined)[] = [];
  const llm = {
    locate: async () => ({ japan: null, outside: [] }),
    classify: async () => { throw new Error('unused'); },
    async *respond(_task: LlmTask, _input: RespondInput) {
      for (const event of events) {
        yield event;
        if (event.type === 'edit') replies.push(event.reply);
      }
    },
    extractBrief: vi.fn(async () => ({ tip: 'Visit early.', todos: [{ kind: 'reserve' as const, title: 'Reserve entry', note: null }] })),
    extractStops: vi.fn(async (day: Pick<PlanDay, 'title' | 'body'>) => [{ name: day.title.split('|')[1].trim(), note: null, time: null, hours: null, closes: null, transit: null }]),
  } satisfies TripLlm;
  return { llm, replies };
}

async function run(llm: TripLlm, effect: Exclude<Effect, null>, state: TripState, observe?: (event: EffectObservation) => void) {
  const events = runEffect(llm, effect, { text: 'x', state, history: [] }, signal(), observe);
  const streamed = [];
  for (let step = await events.next(); ; step = await events.next()) {
    if (step.done) return { reply: step.value, streamed };
    streamed.push(step.value);
  }
}

function drafted(): TripState {
  const draft = parseDraft(kyoto, stays);
  return {
    ...initialState(4, 'en'), stage: 'review', stays,
    preamble: draft.preamble, footer: draft.footer, days: draft.days.map((d) => ({ ...d, stops: [] })),
  };
}

describe('runEffect: itinerary', () => {
  it('streams the draft to the panel, splits it into days and replies with the overview', async () => {
    const state = { ...initialState(4, 'en'), stays };
    const split = kyoto.indexOf('- 07:30');
    const { llm } = scripted([
      { type: 'text', delta: kyoto.slice(0, split) },
      { type: 'text', delta: '- ' },
      { type: 'text', delta: kyoto.slice(split + 2) },
    ]);
    const { reply, streamed } = await run(llm, { type: 'itinerary' }, state);
    expect(streamed.filter((e) => e.type === 'text')).toEqual([]);
    expect(streamed[0]).toMatchObject({ type: 'draft', state: { days: [], preamble: null } });
    const drafts = streamed.filter(e => e.type === 'draft');
    expect(drafts.map(e => e.state.days.length)).toEqual([0, 1]);
    expect(drafts[1].state).toMatchObject({
      days: [state.days[0]], tip: 'Visit early.', todos: [{ title: 'Reserve entry' }],
    });
    expect(state.lodging).toBeNull();
    expect(llm.extractStops).toHaveBeenCalledTimes(4);
    expect(llm.extractBrief).toHaveBeenCalledTimes(1);
    expect(state.days.map((d) => [d.stayRef, d.stops[0]?.name])).toEqual([
      ['h1', 'Kyoto Station area · Nishiki Market (light)'],
      ['h1', 'Fushimi Inari Taisha · Tofuku-ji · Gion (standard)'],
      ['h1', 'Nijo Castle · Nishiki Market (light)'],
      [null, 'Departure (light)'],
    ]);
    expect(llm.extractBrief).toHaveBeenCalledWith(state.preamble, 'en', expect.any(AbortSignal));
    expect(state).toMatchObject({ tip: 'Visit early.', todos: [{ kind: 'reserve', title: 'Reserve entry', note: null }] });
    expect(reply).toMatch(/^Kyoto 3 nights, one base[\s\S]*The full itinerary is in the trip panel\.$/);
  });

  it('grounds stays by search date and applies the same three-plus-two split in the streamed and saved days', async () => {
    const state = initialState(4, 'en');
    state.requirements = { departureDate: '2026-12-01', returnDate: '2026-12-06' };
    const tokyo = { city: 'Tokyo', nights: 3, checkIn: '2026-12-01', refs: [] };
    const osaka = { city: 'Osaka', nights: 2, checkIn: '2026-12-04', refs: [] };
    const results = [
      { callId: 't1', place: 'Tokyo', stay: tokyo, name: 'Hotel Kanda' },
      { callId: 't2', place: 'Tokyo Station', stay: tokyo, name: 'Hotel Marunouchi' },
      { callId: 't3', place: 'Osaka', stay: osaka, name: 'Hotel Namba' },
    ].map(({ callId, place, stay, name }) => ({
      callId, tool: 'searchHotels', isError: false,
      args: { place, checkInParam: { checkInDate: stay.checkIn, stayNights: stay.nights } },
      content: JSON.stringify({ hotels: [{ name }] }),
    }));
    const events: LoopEvent[] = results.flatMap((result, i) => [
      { type: 'tool_call', name: result.tool, args: result.args },
      { type: 'lodging', args: result.args },
      { type: 'tool_results', results: results.slice(0, i + 1) },
    ]);
    // Separate panels each start their card refs at r1. Tokyo cites the search before the retry.
    for (const [source, name] of [['t3', 'Hotel Namba'], ['t1', 'Hotel Kanda']]) {
      events.push({ type: 'show_results', results, input: { panel: 'hotels', items: [
        { source, id: null, title: { original: name, translation: null }, details: [], amenities: [], summary: null },
      ] } });
    }
    const preamble = '# Japan draft\n\n**Overview**: Tokyo and Osaka';
    const text = [
      '# Japan draft', '**Stays**: echoed split', '', '**Overview**: Tokyo and Osaka', '',
      'Day 1 | Tokyo', '- Tonight: Hotel Kanda', 'Day 2 | Tokyo', '- Tonight: Hotel Kanda',
      'Day 3 | Osaka day trip', '- Tonight: Hotel Namba', 'Day 4 | Osaka', '- Tonight: Hotel Namba',
      'Day 5 | Osaka', '- Tonight: Hotel Namba', 'Day 6 | Departure', '- Tonight: Unknown Hotel', '',
    ].join('\n');
    events.push({ type: 'text', delta: text }, { type: 'text', delta: '- Fly home.' });
    const { llm } = scripted(events);
    const { reply, streamed } = await run(llm, { type: 'itinerary' }, state);
    expect(state.lodging).toEqual([{ ...tokyo, refs: ['h2'] }, { ...osaka, refs: ['h1'] }]);
    const lastDraft = streamed.filter(e => e.type === 'draft').at(-1)?.state;
    expect(lastDraft?.days.map(d => d.stayRef)).toEqual(['h2', 'h2', 'h2', 'h1', 'h1']);
    expect(lastDraft?.preamble).toBe(preamble);
    expect(state.days.map(d => d.stayRef)).toEqual(['h2', 'h2', 'h2', 'h1', 'h1', null]);
    expect(state.days[5].body).toBe('- Fly home.');
    expect(state.preamble).toBe(preamble);
    expect(reply).toBe('**Stays**: Tokyo 3 nights → Osaka 2 nights | 1 hotel change\n\nTokyo and Osaka\n\nThe full itinerary is in the trip panel.');
  });

  it('clears the shown prefix after a search and ignores a withdrawn extraction', async () => {
    const state = initialState();
    const { llm } = scripted([]);
    let finishWithdrawn!: (value: Awaited<ReturnType<typeof llm.extractStops>>) => void;
    const withdrawn = new Promise<Awaited<ReturnType<typeof llm.extractStops>>>(resolve => { finishWithdrawn = resolve; });
    llm.extractStops.mockImplementationOnce(async () => []).mockImplementationOnce(() => withdrawn);
    const stream = runEffect({
      ...llm,
      async *respond() {
        yield { type: 'text', delta: 'Old\nDay 1 | A\nDay 2 | B\nDay 3 | C\n' };
        yield { type: 'text', delta: '- continuing' };
        yield { type: 'discard_text' };
        finishWithdrawn([{ name: 'Withdrawn stop', note: null, time: null, hours: null, closes: null, transit: null }]);
        yield { type: 'text', delta: 'New\nDay 1 | D\n- park' };
      },
    }, { type: 'itinerary' }, { state, history: [], text: null }, signal());
    const events = [];
    for await (const event of stream) events.push(event);
    const search = events.findIndex(e => e.type === 'status' && e.phase === 'searching');
    expect(events[search + 1]).toMatchObject({ type: 'draft', state: { preamble: null, days: [], tip: null, todos: [] } });
    expect(events.filter(e => e.type === 'draft').map(e => e.state.days.map(d => d.title))).toEqual([[], ['Day 1 | A'], []]);
    expect(state.days).toMatchObject([{ title: 'Day 1 | D', stops: [{ name: 'D' }] }]);
  });

  it('fails before organizing if a settled extraction rejects while writing', async () => {
    const state = initialState();
    const { llm } = scripted([{ type: 'text', delta: 'Day 1 | A\nDay 2 | B\n' }, { type: 'text', delta: '- more' }]);
    llm.extractStops.mockRejectedValueOnce(new Error('stops unavailable'));
    const events = runEffect(llm, { type: 'itinerary' }, { state, history: [], text: null }, signal());
    expect((await events.next()).value).toMatchObject({ type: 'draft' });
    expect((await events.next()).value).toEqual({ type: 'status', phase: 'writing' });
    await expect(events.next()).rejects.toThrow('stops unavailable');
    expect(state.days).toEqual([]);
  });

  it('fails on an empty draft so the old state is kept', async () => {
    const { llm } = scripted([{ type: 'text', delta: 'narration' }, { type: 'discard_text' }]);
    await expect(run(llm, { type: 'itinerary' }, initialState(4, 'en'))).rejects.toThrow('Empty itinerary');
  });
});

const closedTower = 'Osaka Castle Main Tower';
function writeSecondDay(sight: string): LoopEvent {
  return { type: 'edit', call: { name: 'write_day', args: { day: 2, markdown: `Day 2 | ${sight}\n- 09:00 ${sight}` } }, results: [] };
}

it('repairs only the affected itinerary day and keeps repair narration out of the draft', async () => {
  const state = initialState(0, 'en');
  state.requirements.departureDate = '2026-12-28';
  const draft = `Overview\nDay 1 | Arrival\nDay 2 | ${closedTower}\n- 09:00 ${closedTower}`;
  const initial = scripted([{ type: 'text', delta: draft }]);
  const repair = scripted([
    { type: 'tool_call', name: 'write_day', args: {} }, writeSecondDay(closedTower), writeSecondDay('Osaka Castle Park'),
    { type: 'discard_text' }, { type: 'text', delta: 'Updated the day.' },
  ]);
  const respond = vi.fn((task: LlmTask, input: RespondInput) => (task === 'itinerary' ? initial : repair).llm.respond(task, input));
  const observed: EffectObservation[] = [];
  const { streamed } = await run({ ...initial.llm, respond }, { type: 'itinerary' }, state, e => observed.push(e));
  expect(respond).toHaveBeenCalledTimes(2);
  expect(respond.mock.calls[1].slice(0, 2)).toEqual(['revise', {
    text: expect.stringContaining('Day 2 (2026-12-29): Osaka Castle Main Tower'), state, history: [], target: { days: [1], nights: [] },
  }]);
  expect(observed.filter(e => e.type === 'closure_repair')).toEqual([{ type: 'closure_repair', violations: [{
    dayIndex: 1, date: '2026-12-29', stopName: closedTower, pageId: 'osaka/osaka-castle-main-tower', placeTitle: closedTower,
  }] }]);
  expect(observed.filter(e => e.type === 'text' || e.type === 'discard_text')).toEqual([{ type: 'text', delta: draft }]);
  expect(repair.replies).toEqual([expect.stringContaining('Day 2 (2026-12-29): Osaka Castle Main Tower closed'), 'ok']);
  expect(initial.llm.extractStops.mock.calls.map(([day]) => day.title)).toEqual(['Day 1 | Arrival', 'Day 2 | Osaka Castle Main Tower', 'Day 2 | Osaka Castle Park']);
  expect(initial.llm.extractBrief).toHaveBeenCalledTimes(1);
  expect(state.days.map(day => day.stops[0].name)).toEqual(['Arrival', 'Osaka Castle Park']);
  expect(streamed.slice(-3)).toEqual([{ type: 'status', phase: 'searching' }, { type: 'status', phase: 'organizing' }, { type: 'draft', state }]);
});

it('finishes an open itinerary in one model turn', async () => {
  const state = initialState(0, 'en');
  state.requirements.departureDate = '2026-12-27';
  const { llm } = scripted([{ type: 'text', delta: `Day 1 | ${closedTower}\n- 09:00 ${closedTower}` }]);
  const respond = vi.spyOn(llm, 'respond');
  await run(llm, { type: 'itinerary' }, state);
  expect(respond).toHaveBeenCalledTimes(1);
});

it('rejects a closed day rewrite during a user revision and accepts an open replacement', async () => {
  const state = drafted();
  state.requirements.departureDate = '2026-12-28';
  const { llm, replies } = scripted([writeSecondDay(closedTower), writeSecondDay('Osaka Castle Park')]);
  await run(llm, { type: 'revise', target: { days: [1], nights: [] } }, state);
  expect(replies).toEqual([expect.stringContaining('Day 2 (2026-12-29): Osaka Castle Main Tower closed'), 'ok']);
  expect(state.days[1].title).toBe('Day 2 | Osaka Castle Park');
  expect(llm.extractStops).toHaveBeenCalledTimes(1);
});

describe('runEffect: revise', () => {
  const day3 = '**Day 3 | Nijo Castle (light)**\n- 09:30 Nijo Castle\n- Tonight: Miyako Hotel Kyoto Hachijo';

  it('rewrites only the target day and keeps its hotel when its night is not a target', async () => {
    const before = drafted();
    const state = structuredClone(before);
    const { llm, replies } = scripted([
      { type: 'edit', call: { name: 'write_day', args: { day: 2, markdown: '**Day 2 | Gion (light)**\n- 17:00 Gion' } }, results: [] },
      { type: 'edit', call: { name: 'write_day', args: { day: 3, markdown: day3 } }, results: [] },
      { type: 'edit', call: { name: 'use_stay', args: { hotelId: '13249', days: [3] } }, results: [] },
      { type: 'text', delta: 'Day 3 is lighter now.' },
    ]);
    const { reply } = await run(llm, { type: 'revise', target: { days: [2], nights: [] } }, state);
    expect(replies).toEqual([
      'Day 2 is not part of this edit. Only rewrite day 3.',
      'ok',
      'The nights after day 3 are not part of this edit. Only change the nights after day (none).',
    ]);
    expect(state.days[2]).toEqual({ title: 'Day 3 | Nijo Castle (light)', body: '- 09:30 Nijo Castle', stops: [{ name: 'Nijo Castle (light)', note: null, time: null, hours: null, closes: null, transit: null }], stayRef: 'h1' });
    expect([state.days[0], state.days[1], state.days[3]]).toEqual([before.days[0], before.days[1], before.days[3]]);
    expect(state.preamble).toBe(before.preamble);
    expect(llm.extractBrief).not.toHaveBeenCalled();
    expect(reply).toBe('Day 3 is lighter now.');
  });

  it('replaces the brief when the preamble is rewritten', async () => {
    const state = drafted();
    const markdown = 'Overview: Visit early.\n\nBefore you go\n- Reserve entry';
    const { llm } = scripted([{ type: 'edit', call: { name: 'write_preamble', args: { markdown: '**Stays**: invented split\n' + markdown } }, results: [] }]);
    await run(llm, { type: 'revise', target: { days: [], nights: [] } }, state);
    expect(llm.extractBrief).toHaveBeenCalledWith(markdown, 'en', expect.any(AbortSignal));
    expect(state).toMatchObject({ preamble: markdown, tip: 'Visit early.', todos: [{ kind: 'reserve', title: 'Reserve entry', note: null }] });
  });

  it('moves a target night to a grounded hotel and refuses one it never showed', async () => {
    const state = drafted();
    const { llm, replies } = scripted([
      { type: 'edit', call: { name: 'use_stay', args: { hotelId: 'nope', days: [1] } }, results: [] },
      { type: 'edit', call: { name: 'use_stay', args: { hotelId: '13249', days: [1, 2, 3] } }, results: [] },
    ]);
    const { reply } = await run(llm, { type: 'revise', target: { days: [], nights: [0, 1, 2] } }, state);
    expect(replies).toEqual(['Hotel nope is not among the hotels you showed. Show it with show_results first.', 'ok']);
    expect(state.days.map((d) => d.stayRef)).toEqual(['h3', 'h3', 'h3', null]);
    expect(reply).toBeNull();
  });

  it('writes the hotel lines from stays: a day written without one keeps its hotel, use_stay moves a night', async () => {
    const state = drafted();
    const { llm, replies } = scripted([
      { type: 'edit', call: { name: 'write_day', args: { day: 2, markdown: '**Day 2 | Gion (light)**\n- 17:00 Gion' } }, results: [] },
      { type: 'edit', call: { name: 'use_stay', args: { hotelId: '13249', days: [3] } }, results: [] },
      { type: 'edit', call: { name: 'write_day', args: { day: 3, markdown: '**Day 3 | Nijo Castle (light)**\n- 09:30 Nijo Castle' } }, results: [] },
    ]);
    await run(llm, { type: 'revise', target: { days: [1, 2], nights: [2] } }, state);
    expect(replies).toEqual(['ok', 'ok', 'ok']);
    expect(renderPlan(state, 'en')).toContain([
      '**Day 2 | Gion (light)**\n- 17:00 Gion\n- Tonight: hotel MONday Kyoto Marutamachi (from 1093.33 CNY per night)',
      '**Day 3 | Nijo Castle (light)**\n- 09:30 Nijo Castle\n- Tonight: Miyako Hotel Kyoto Hachijo (from 1395.67 CNY per night)',
    ].join('\n\n'));
  });

  it('leaves no old hotel name after the draft when use_stay changes the hotel', async () => {
    const state = { ...initialState(4, 'en'), stays };
    const draft = `${kyoto}\n\n---\n\n**About the stay**: all three nights at hotel MONday Kyoto Marutamachi, a short walk from the subway.`;
    await run(scripted([{ type: 'text', delta: draft }]).llm, { type: 'itinerary' }, state);
    const { llm } = scripted([{ type: 'edit', call: { name: 'use_stay', args: { hotelId: '13249', days: [1, 2, 3] } }, results: [] }]);
    await run(llm, { type: 'revise', target: { days: [], nights: [0, 1, 2] } }, state);
    const plan = renderPlan(state, 'en') ?? '';
    expect(plan).not.toContain('MONday');
    expect(plan.match(/- Tonight: Miyako Hotel Kyoto Hachijo/g)).toHaveLength(3);
    expect(plan.endsWith('leave plenty of time for check-in\n\nHotel prices are per night and may change — please confirm availability before booking.')).toBe(true);
  });

  it('asks for exactly one day when write_day gets several', async () => {
    const state = drafted();
    const { llm, replies } = scripted([
      { type: 'edit', call: { name: 'write_day', args: { day: 3, markdown: `${day3}\n\n**Day 4 | Extra (light)**` } }, results: [] },
    ]);
    await run(llm, { type: 'revise', target: { days: [2], nights: [] } }, state);
    expect(replies).toEqual(['Write exactly one day, starting with its "Day N | …" header line.']);
    expect(state.days).toEqual(drafted().days);
  });
});
