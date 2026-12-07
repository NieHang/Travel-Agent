import { AIMessage, AIMessageChunk, HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { DynamicStructuredTool, tool, type StructuredToolInterface } from '@langchain/core/tools';
import { convertToOpenAITool } from '@langchain/core/utils/function_calling';
import fc from 'fast-check';
import { z } from 'zod';
import type { Classified } from './commands.js';
import { BaseCallbackHandler } from '@langchain/core/callbacks/base';

const model = vi.hoisted(() => ({
  seen: [] as BaseMessage[][],
  streamOptions: [] as { runName?: string }[],
  bound: [] as { name: string; description: string; schema: unknown }[],
  classify: vi.fn(),
}));
vi.mock('../llm/model.factory.js', () => ({
  createChatModel: vi.fn(() => ({
    withStructuredOutput: () => ({ invoke: model.classify }),
    bindTools: (tools: { name: string; description: string; schema: unknown }[]) => {
      model.bound = tools;
      return {
        async stream(messages: BaseMessage[], options: { runName?: string }) {
          model.seen.push([...messages]);
          model.streamOptions.push(options);
          return (async function* () {
            yield new AIMessageChunk({ content: 'ok' });
          })();
        },
      };
    },
  })),
}));

import { CLASSIFY_PROMPT, knownJapanPlace, LOCATE_PROMPT, countNights, ModelTripLlm, type LlmTask, type RespondInput } from './llm.js';
import { HOTEL_PLACE_RULE } from './prompts.js';
import { initialState } from './state.js';
import { editTools, type LoopEvent } from './tool-loop.js';
import { loadLibrary, READ_WIKI, WikiRead } from '../knowledge/index.js';
import { createChatModel } from '../llm/model.factory.js';

const signal = () => new AbortController().signal;
const systemText = (messages: BaseMessage[]) => messages[0].text;

async function respond(llm: ModelTripLlm, task: LlmTask, input: RespondInput = { text: 'next', state: initialState(), history: [] }) {
  model.seen = [];
  for await (const _ of llm.respond(task, input, signal()));
  return systemText(model.seen[0]);
}

const BoundToolSchema = z.object({
  function: z.object({ parameters: z.object({ properties: z.record(z.object({ description: z.string().optional() })) }) }),
});

const history = Array.from({ length: 30 }, (_, i) => (i % 2 ? new AIMessage(`m${i}`) : new HumanMessage(`m${i}`)));
const chatted: Classified = {
  intent: 'chat', locale: 'zh', clarify: null, revise: null,
  patch: { destination: null, tripType: null, departureDate: null, returnDate: null, travelers: null, preferences: null, budget: null, budgetCurrency: null },
};

describe('ModelTripLlm', () => {
  beforeEach(() => {
    model.seen = [];
    model.streamOptions = [];
    model.bound = [];
    model.classify.mockReset().mockResolvedValue(chatted);
  });

  it.each([
    [{ japan: ' Fukuoka ', outside: [' Seoul ', '', '   '] }, { japan: 'Fukuoka', outside: ['Seoul'] }],
    [{ japan: '   ', outside: [' 成都 '] }, { japan: null, outside: ['成都'] }],
    [{ japan: null, outside: [] }, { japan: null, outside: [] }],
  ])('locates a destination with the dedicated prompt and normalises %j', async (output, expected) => {
    model.classify.mockResolvedValue(output);
    const abort = signal();
    expect(await new ModelTripLlm().locate('Seoul then Fukuoka', abort)).toEqual(expected);
    const [sent, options] = model.classify.mock.calls[0] as [BaseMessage[], { signal: AbortSignal }];
    expect(sent.map((message) => message.text)).toEqual([LOCATE_PROMPT, 'Seoul then Fukuoka']);
    expect(options).toEqual({ signal: abort, runName: 'trip.locate' });
    expect(createChatModel).toHaveBeenCalledWith({ operation: 'trip.locate', callbacks: undefined });
  });

  it('limits suggested destinations and answers to Japan', async () => {
    expect(CLASSIFY_PROMPT).toContain('Suggested destinations (clarify options only) are places in Japan');
    expect(await respond(new ModelTripLlm(), 'answer')).toContain('Hilda covers travel in Japan only. If the user asks about visiting a place outside Japan, say briefly that Hilda only plans trips in Japan, and call no tools.');
  });

  it('tells both tasks that a hotel price is per night', async () => {
    for (const task of ['answer', 'itinerary'] as const)
      expect(await respond(new ModelTripLlm(), task)).toContain("A hotel's lowestPrice is per night, not for the whole stay.");
  });

  it('uses the injected date in the system prompt sent by respond', async () => {
    expect(await respond(new ModelTripLlm(undefined, { today: '2026-01-15' }), 'answer'))
      .toContain('Today is 2026-01-15.');
  });

  it('passes callbacks to classify, respond and both extractors', async () => {
    class ExtraHandler extends BaseCallbackHandler { name = 'extra'; }
    const callbacks = [new ExtraHandler()];
    const llm = new ModelTripLlm(undefined, { callbacks });
    const input = { text: 'next', state: initialState(), history: [] };
    vi.mocked(createChatModel).mockClear();
    await llm.classify(input, signal());
    await respond(llm, 'answer');
    model.classify.mockResolvedValue({ stops: [] });
    await llm.extractStops({ title: 'Day 1', body: '' }, 'zh', signal());
    model.classify.mockResolvedValue({ tip: null, todos: [] });
    await llm.extractBrief('Overview', 'zh', signal());
    expect(vi.mocked(createChatModel).mock.calls).toEqual([
      [{ operation: 'trip.classify', callbacks }],
      [{ operation: 'trip.respond', callbacks }],
      [{ operation: 'trip.extract_stops', callbacks }],
      [{ operation: 'trip.extract_brief', callbacks }],
    ]);
  });

  it('names each generation for the Langfuse trace', async () => {
    const llm = new ModelTripLlm();
    await llm.classify({ text: 'next', state: initialState(), history: [] }, signal());
    expect(model.classify.mock.calls.at(-1)?.[1]).toMatchObject({ runName: 'trip.classify' });
    model.classify.mockResolvedValue({ japan: null, outside: ['Lisbon'] });
    await llm.locate('Lisbon', signal());
    expect(model.classify.mock.calls.at(-1)?.[1]).toMatchObject({ runName: 'trip.locate' });
    await respond(llm, 'answer');
    expect(model.streamOptions.at(-1)).toMatchObject({ runName: 'trip.respond' });
    model.classify.mockResolvedValue({ stops: [] });
    await llm.extractStops({ title: 'Day 1', body: '' }, 'en', signal());
    expect(model.classify.mock.calls.at(-1)?.[1]).toMatchObject({ runName: 'trip.extract_stops' });
  });

  it('answers with every message of the context, not only the last 20', async () => {
    const input = { text: 'next', state: initialState(), history };
    for await (const _ of new ModelTripLlm().respond('answer', input, new AbortController().signal));
    expect(model.seen[0].slice(1, 31)).toEqual(history);
  });

  it('keeps the first clarify options when the model returns too many', async () => {
    model.classify.mockResolvedValue({ ...chatted, clarify: { field: 'destination', question: '去哪？', options: ['北京', '上海', '广州', '深圳', '成都', '杭州'] } });
    const classified = await new ModelTripLlm().classify({ text: '想出去玩', state: initialState(), history: [] }, signal());
    expect(classified.clarify?.options).toEqual(['北京', '上海', '广州', '深圳', '成都']);
  });

  it('gives classify the date to resolve relative dates', async () => {
    await new ModelTripLlm(undefined, { today: '2026-10-30' }).classify({ text: '12月1号出发', state: initialState(), history: [] }, signal());
    const [sent] = model.classify.mock.calls[0] as [BaseMessage[]];
    expect(systemText(sent)).toContain('Today is 2026-10-30.');
  });

  it('classifies with every message of the context', async () => {
    await new ModelTripLlm().classify({ text: 'next', state: initialState(), history }, new AbortController().signal);
    const [sent] = model.classify.mock.calls[0] as [BaseMessage[]];
    expect(sent.slice(1, 31)).toEqual(history);
  });

  it('lists only named wiki entry pages when specific cities are named, without injecting unnamed day-trip cities', async () => {
    const state = { ...initialState(), requirements: { destination: '東京', preferences: 'VISIT OSAKA' } };
    const system = await respond(new ModelTripLlm(), 'itinerary', { state, text: '5 nights', history: [new HumanMessage('Nara')] });
    const wikiBlock = system.split('Wiki city entry pages for read_wiki:\n')[1];
    expect(wikiBlock).toContain('- tokyo: Tokyo');
    expect(wikiBlock).toContain('- osaka: Osaka');
    expect(wikiBlock).not.toContain('- kyoto: Kyoto');
    expect(wikiBlock).not.toContain('- nara: Nara');
    expect(wikiBlock).not.toContain('Other cities, for day trips only');
  });

  it.each(['Japan', 'Tokyo, Kyoto, Osaka, Nara'])('lists every wiki city entry for %s', async (destination) => {
    const state = { ...initialState(), requirements: { destination } };
    const system = await respond(new ModelTripLlm(), 'itinerary', { state, text: null, history: [] });
    for (const city of ['Kyoto', 'Nara', 'Osaka', 'Tokyo']) expect(system).toContain(`- ${city.toLowerCase()}: ${city}`);
  });

  it('limits itinerary provider tools to hotel search, overrides the place country instruction, and keeps all tools for answer and revise', async () => {
    const searchHotels = new DynamicStructuredTool({
      name: 'mcp_rollingGo_searchHotels',
      description: 'Search hotels',
      schema: {
        type: 'object',
        properties: { place: { type: 'string', description: '目的地（格式：城市 国家）' } },
      } as never,
      func: async (args) => ({ content: JSON.stringify(args), isError: false }),
    });
    const otherTools = ['searchFlights', 'searchPlaces'].map(name =>
      tool(async () => '[]', { name, description: name, schema: z.object({}) }));
    const llm = new ModelTripLlm({ mcpManager: { getTools: () => [searchHotels, ...otherTools] } });
    const itinerary = (await respond(llm, 'itinerary')).replace(/\s+/g, ' ');
    expect(model.bound.map(t => t.name)).toEqual(['mcp_rollingGo_searchHotels', 'read_wiki', 'show_results']);
    const boundHotel = model.bound[0] as unknown as DynamicStructuredTool;
    expect(boundHotel.description).toContain(HOTEL_PLACE_RULE);
    const placeProp = (boundHotel.schema as { properties: { place: { description: string } } }).properties.place;
    expect(placeProp.description).toBe(HOTEL_PLACE_RULE);
    expect(placeProp.description).not.toContain('城市 国家');
    await expect(boundHotel.invoke({ place: '大阪' })).resolves.toEqual({ content: '{"place":"大阪"}', isError: false });
    expect(itinerary).toContain('Plan the route before searching hotels');
    expect(itinerary).toContain("The app writes the stays line above the Overview and each day's hotel");
    for (const task of ['answer', 'revise'] as const) {
      await respond(llm, task);
      expect(model.bound.map(t => t.name)).toEqual(['mcp_rollingGo_searchHotels', 'searchFlights', 'searchPlaces', 'read_wiki', 'show_results',
        ...(task === 'revise' ? ['write_day', 'write_preamble', 'use_stay'] : [])]);
    }
  });

  it('keeps planning rules out of classify', async () => {
    await new ModelTripLlm().classify({ text: 'next', state: initialState(), history: [] }, signal());
    const [sent] = model.classify.mock.calls[0] as [BaseMessage[]];
    expect(systemText(sent)).not.toContain('Planning rules:');
  });

  it('fast-paths known Japan destinations without calling createChatModel and falls back on unrecognized strings', async () => {
    const library = loadLibrary();
    const llm = new ModelTripLlm();
    const knownTokens = ['Japan', '日本', 'Tokyo', '東京', 'Kyoto', '京都', 'Osaka', '大阪', 'Nara', '奈良', 'Hokkaido', '北海道', 'Fukuoka', 'Hakone', 'Mount Fuji', '富士山'];
    const separators = [' -> ', ' → ', '、', ', ', '，', '/', '／', '·', '+', ' & ', ' and '];

    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...knownTokens), { minLength: 1, maxLength: 4 }),
        fc.constantFrom(...separators),
        async (tokens, sep) => {
          const raw = `  ${tokens.join(sep)}  `;
          vi.mocked(createChatModel).mockClear();
          expect(knownJapanPlace(raw, library.values())).toEqual({ japan: raw.trim(), outside: [] });
          expect(await llm.locate(raw, signal())).toEqual({ japan: raw.trim(), outside: [] });
          expect(createChatModel).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 50 },
    );

    const outsideTokens = ['Seoul', 'Lisbon', '成都', 'Paris', 'Bangkok'];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...knownTokens),
        fc.constantFrom(...outsideTokens),
        fc.constantFrom(...separators),
        fc.boolean(),
        async (jp, outside, sep, outsideFirst) => {
          const raw = outsideFirst ? `${outside}${sep}${jp}` : `${jp}${sep}${outside}`;
          expect(knownJapanPlace(raw, library.values())).toBeNull();
          vi.mocked(createChatModel).mockClear();
          model.classify.mockResolvedValue({ japan: jp, outside: [outside] });
          expect(await llm.locate(raw, signal())).toEqual({ japan: jp, outside: [outside] });
          expect(createChatModel).toHaveBeenCalledWith({ operation: 'trip.locate', callbacks: undefined });
        },
      ),
      { numRuns: 30 },
    );

    for (const fallback of [
      '',
      '   ',
      'Seoul then Fukuoka',
      '成都',
      'Lisbon',
      'Japan (fly into Tokyo, out of Osaka)',
      'Tokyo 2 nights, Kyoto 1 night',
      'Tokyo, ',
    ]) {
      expect(knownJapanPlace(fallback, library.values())).toBeNull();
    }
  });

  it('preloads matched city wiki entry pages on itinerary turns, emits wiki_read, and marks them returned in read_wiki', async () => {
    const state = {
      ...initialState(3, 'en'),
      requirements: { destination: '東京', preferences: 'VISIT OSAKA', departureDate: '2026-11-24', returnDate: '2026-11-27' },
    };
    const events: LoopEvent[] = [];
    for await (const event of new ModelTripLlm().respond('itinerary', { state, text: '5 nights', history: [] }, signal())) {
      events.push(event);
    }
    expect(events[0]).toEqual({
      type: 'wiki_read',
      pages: expect.arrayContaining([
        { id: 'tokyo', title: 'Tokyo' },
        { id: 'osaka', title: 'Osaka' },
      ]),
    });
    expect(events[0].type === 'wiki_read' && events[0].pages).toHaveLength(2);
    const context = JSON.parse(model.seen[0].at(-2)?.text ?? '{}') as { serverContext: { preloadedWiki?: string } };
    expect(context.serverContext.preloadedWiki).toContain('# Tokyo');
    expect(context.serverContext.preloadedWiki).toContain('# Osaka');
    expect(context.serverContext.preloadedWiki).not.toContain('# Kyoto');

    const readTool = model.bound.find((t) => t.name === READ_WIKI) as unknown as StructuredToolInterface;
    const dup = await readTool.invoke({ pages: ['tokyo'] }) as WikiRead;
    expect(dup).toBeInstanceOf(WikiRead);
    expect(dup.pages).toEqual([]);
    expect(dup.content).toContain('Wiki page "tokyo" was already returned above.');
  });

  it('omits preloadedWiki and preloaded wiki_read when destination is generic Japan', async () => {
    const state = { ...initialState(3, 'en'), requirements: { destination: 'Japan' } };
    const events: LoopEvent[] = [];
    for await (const event of new ModelTripLlm().respond('itinerary', { state, text: null, history: [] }, signal())) {
      events.push(event);
    }
    expect(events.some((e) => e.type === 'wiki_read')).toBe(false);
    const context = JSON.parse(model.seen[0].at(-2)?.text ?? '{}') as { serverContext: { preloadedWiki?: string } };
    expect(context.serverContext.preloadedWiki).toBeUndefined();
  });
});

describe('countNights', () => {
  it('counts nights between the trip dates, 0 for a same-day trip', () => {
    expect(countNights({ departureDate: '2026-12-01', returnDate: '2026-12-03' })).toBe(2);
    expect(countNights({ departureDate: '2026-12-01', returnDate: '2026-12-01' })).toBe(0);
    expect(countNights({ departureDate: '2026-12-01' })).toBeNull();
  });
});

it('extracts the brief from the preamble and caps the checklist at eight items', async () => {
  const todo = { kind: 'reserve', title: 'Book entry', note: null };
  model.classify.mockReset().mockResolvedValue({ tip: 'Visit early.', todos: Array(9).fill(todo) });
  const preamble = 'Overview: Visit early.\nBefore you go\n- Book entry';
  const abort = signal();
  const brief = await new ModelTripLlm().extractBrief(preamble, 'en', abort);
  expect(brief.tip).toBe('Visit early.');
  expect(brief.todos).toHaveLength(8);
  expect(brief.todos[0]).toEqual(todo);
  const [messages, config] = model.classify.mock.calls[0] as [BaseMessage[], unknown];
  expect(messages[1].text).toBe(preamble);
  expect(config).toMatchObject({ signal: abort, runName: 'trip.extract_brief' });
});

describe('extractStops', () => {
  it('requires explicit nullable panel fields from the model', async () => {
    model.classify.mockReset().mockResolvedValue({ stops: [{ name: 'Castle', note: null, time: null }] });
    await expect(new ModelTripLlm().extractStops({ title: 'Day 1', body: 'Castle' }, 'en', signal())).rejects.toThrow();
  });

  it('reads one day, header and body, and returns its stops', async () => {
    model.classify.mockReset().mockResolvedValue({ stops: [{ name: 'Nijo Castle', note: null, time: '09:30', hours: null, closes: null, transit: null }] });
    const stops = await new ModelTripLlm().extractStops({ title: 'Day 3 | Nijo Castle (light)', body: '- 09:30 Nijo Castle' }, 'en', signal());
    expect(stops).toEqual([{ name: 'Nijo Castle', note: null, time: '09:30', hours: null, closes: null, transit: null }]);
    const [sent] = model.classify.mock.calls[0] as [BaseMessage[]];
    expect(sent[1].text).toBe('Day 3 | Nijo Castle (light)\n- 09:30 Nijo Castle');
  });

  it('specifies which places are stops and where travel legs and hours belong', async () => {
    model.classify.mockReset().mockResolvedValue({ stops: [] });
    await new ModelTripLlm().extractStops({ title: 'Day 1', body: '' }, 'en', signal());
    const [sent] = model.classify.mock.calls[0] as [BaseMessage[]];
    expect(sent[0].text).toContain("goes in A's transit");
    expect(sent[0].text).toContain('before the first stop in its note');
    expect(sent[0].text).toContain('Omit that text from note. Use null for note if nothing else remains.');
    expect(sent[0].text).toContain('never a route or an arrow');
    expect(sent[0].text).toContain('The hotel is never a stop');
    expect(sent[0].text).toContain('A station is a stop only where');
    expect(sent[0].text).toContain('make each place its own stop');
  });

  it('clears transit on the final stop and trims blank transit strings in code', async () => {
    model.classify.mockReset().mockResolvedValue({
      stops: [
        { name: 'Museum', note: null, time: '09:30', hours: null, closes: null, transit: '  subway  ' },
        { name: 'Market', note: null, time: '12:00', hours: null, closes: null, transit: '   ' },
        { name: 'Shrine', note: null, time: '15:00', hours: null, closes: null, transit: 'by subway' },
      ],
    });
    const stops = await new ModelTripLlm().extractStops({ title: 'Day 1', body: '' }, 'en', signal());
    expect(stops.map((s) => s.transit)).toEqual(['subway', null, null]);
  });
});

describe('revise', () => {
  beforeEach(() => {
    model.seen = [];
  });

  const drafted = () => ({
    ...initialState(3, 'en'),
    stage: 'review' as const,
    preamble: '**Overview**: 2 nights',
    requirements: { destination: 'Kyoto', departureDate: '2026-11-30', returnDate: '2026-12-01' },
    days: [
      { title: 'Day 1 | A (light)', body: '- 10:00 A', stops: [], stayRef: null },
      { title: 'Day 2 | B (light)', body: '- 10:00 B', stops: [{ name: '兴福寺', time: null, note: null, hours: null, closes: null, transit: null }, { name: '东本愿寺', time: '16:00', note: null, hours: null, closes: null, transit: null }], stayRef: null },
    ],
  });

  it('binds the edit tools only for revise, and gives the model the numbered plan and 1-based target', async () => {
    const llm = new ModelTripLlm();
    for await (const _ of llm.respond('revise', { text: 'day 2 lighter', state: drafted(), history: [], target: { days: [1], nights: [] } }, signal()));
    expect(model.bound.map(t => t.name)).toEqual(['read_wiki', 'show_results', 'write_day', 'write_preamble', 'use_stay']);
    const context = JSON.parse(model.seen[0].at(-2)?.text ?? '{}') as { serverContext: { plan: string; target: unknown } };
    expect(context.serverContext.plan).toContain('[D2] **Day 2 | B (light)**');
    expect(context.serverContext).toMatchObject({
      tripDates: ['2026-11-30 Mon', '2026-12-01 Tue'],
    });
    expect(context.serverContext.target).toEqual({ days: [2], nights: [] });
    expect(systemText(model.seen[0])).toContain('Task: change only part of the itinerary draft');
    await respond(llm, 'answer');
    expect(model.bound.map(t => t.name)).toEqual(['read_wiki', 'show_results']);
  });

  it('tells the model the app writes hotel lines, so a hotel change rewrites no day', async () => {
    model.seen = [];
    for await (const _ of new ModelTripLlm().respond('revise', { text: 'cheaper hotel', state: drafted(), history: [], target: { days: [], nights: [0] } }, signal()));
    const system = systemText(model.seen[0]).replace(/\s+/g, ' ');
    expect(system).not.toContain("Keep that day's hotel line");
    expect(system).toContain('Never write or fix the stays line yourself.');
    expect(system).toContain('The app writes each day\'s hotel line ("- Tonight: …" / "- 今晚：…") from the hotel of that night. Never write or fix a hotel line yourself.');
    expect(system).toContain('the whole day in the draft\'s format without its hotel line');
    expect(system).toContain('call use_stay with the one you choose: it also updates those days\' hotel lines, so a hotel change needs no write_day.');
    const writeDay = editTools.find((t) => t.name === 'write_day');
    const markdown = writeDay && BoundToolSchema.parse(convertToOpenAITool(writeDay)).function.parameters.properties.markdown;
    expect(markdown?.description).toBe('The whole day in the draft format: its "Day N | …" header line, timeline and alternatives line. The app adds the hotel line.');
  });
});
