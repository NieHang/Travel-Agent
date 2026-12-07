import { AIMessage, AIMessageChunk, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import type { Serialized } from '@langchain/core/load/serializable';
import { MAX_TOOL_ROUNDS, streamToolLoop, type LoopEvent, type StreamingModel } from './tool-loop.js';
import { loadLibrary, READ_WIKI, readWikiTool } from '../knowledge/index.js';
import { groundResults, type ToolResult } from './results.js';

const textChunks = (...parts: string[]) => parts.map((content) => new AIMessageChunk({ content }));
const callChunk = (id: string, name: string, args: unknown, raw = JSON.stringify(args)) =>
  new AIMessageChunk({ content: '', tool_call_chunks: [{ id, name, args: raw, index: 0, type: 'tool_call_chunk' }] });

/** Each invocation streams the next scripted round and records the conversation and options it saw. */
function scripted(rounds: AIMessageChunk[][]): StreamingModel & { seen: BaseMessage[][]; toolChoices: (string | undefined)[] } {
  const seen: BaseMessage[][] = [];
  const toolChoices: (string | undefined)[] = [];
  let i = 0;
  return {
    seen,
    toolChoices,
    async stream(messages, options) {
      seen.push([...messages]);
      toolChoices.push(options.tool_choice);
      const round = rounds[Math.min(i++, rounds.length - 1)];
      return (async function* () {
        yield* round;
      })();
    },
  };
}

const searchHotels = tool(async ({ city }: { city: string }) => `{"hotels":[{"name":"Casa ${city}"}]}`, {
  name: 'searchHotels',
  description: 'search',
  schema: z.object({ city: z.string() }),
});
const broken = tool(async () => {
  throw new Error('provider down');
}, { name: 'broken', description: 'fails', schema: z.object({}) });

async function collect(model: StreamingModel, signal = new AbortController().signal, storedResults: ToolResult[] = []) {
  const events: LoopEvent[] = [];
  for await (const e of streamToolLoop(model, [searchHotels, broken], [new HumanMessage('hi')], storedResults, signal)) events.push(e);
  return events;
}

/** A local tool whose output the loop must pass through untouched and not record. */
const rawTool = (output: string) =>
  tool(async () => output, { name: 'read_notes', description: 'Read notes', schema: z.object({ names: z.array(z.string()) }) });

async function collectUnrecorded(model: StreamingModel, output: string) {
  const events: LoopEvent[] = [];
  const loop = streamToolLoop(model, [searchHotels, rawTool(output)], [new HumanMessage('hi')], [], new AbortController().signal, MAX_TOOL_ROUNDS, new Set(['read_notes']));
  for await (const e of loop) events.push(e);
  return events;
}

const validItem = {
  source: 't1', id: null, title: { original: 'Casa Lisboa', translation: null }, address: null, price: null,
  rating: null, url: null, image: null, details: [], amenities: [], summary: null,
};

describe('streamToolLoop', () => {
  it('traces an unrecorded tool, MCP search and show_results once each through the supplied callbacks', async () => {
    const started: string[] = [];
    const finished: unknown[] = [];
    class TraceHandler extends BaseCallbackHandler {
      name = 'trip-test';
      handleToolStart(serialized: Serialized, _input: string, _runId: string, _parentRunId?: string, _tags?: string[], _metadata?: Record<string, unknown>, runName?: string) {
        started.push(runName ?? serialized.id.at(-1)!);
      }
      handleToolEnd(output: unknown) { finished.push(output); }
    }
    const model = scripted([
      [callChunk('k1', 'read_notes', { names: ['first'] })],
      [callChunk('c1', 'searchHotels', { city: 'Tokyo' })],
      [callChunk('s1', 'show_results', { panel: 'hotels', items: [validItem] })],
      textChunks('done'),
    ]);
    const events: LoopEvent[] = [];
    const handler = new TraceHandler();
    const tracedSearch = tool(async () => '{"hotels":[]}', { name: 'searchHotels', description: 'search', schema: z.object({ city: z.string() }), callbacks: [handler] });
    for await (const e of streamToolLoop(model, [tracedSearch, rawTool('Example notes')], [new HumanMessage('hi')], [], new AbortController().signal, MAX_TOOL_ROUNDS, new Set(['read_notes']), [handler])) events.push(e);
    expect(started).toEqual(['read_notes', 'searchHotels', 'show_results']);
    expect(finished).toHaveLength(3);
    expect(events.filter((e) => e.type === 'show_results')).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: 'text', delta: 'done' });
  });

  it('reports only pages returned, surfaces child sight schedules on area entries, and strips citation URLs', async () => {
    const model = scripted([
      [callChunk('w1', READ_WIKI, { pages: ['tokyo/asakusa-ueno', 'kyoto/missing', 'kyoto/kiyomizu-dera'] })],
      textChunks('done'),
    ]);
    const events: LoopEvent[] = [];
    const reader = readWikiTool(loadLibrary(), 'zh', ['2026-11-24']);
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    try {
      for await (const event of streamToolLoop(model, [reader], [], [], new AbortController().signal, 10, new Set([READ_WIKI]))) events.push(event);
      expect(warn.mock.calls).toEqual([[{ event: 'wiki_miss', id: 'kyoto/missing' }]]);
    } finally {
      warn.mockRestore();
    }
    expect(events.map(event => event.type)).toEqual(['tool_call', 'wiki_read', 'text']);
    expect(events[1]).toEqual({ type: 'wiki_read', pages: [{ id: 'tokyo/asakusa-ueno', title: '浅草与上野' }, { id: 'kyoto/kiyomizu-dera', title: '清水寺' }] });
    const response = model.seen[1].at(-1)?.text;
    expect(response).toContain('Unknown wiki page "kyoto/missing". Pages in this directory: kyoto/');
    expect(response).toContain('[[tokyo/tokyo-national-museum]] (Tokyo National Museum): Open 09:30–17:00');
    expect(response).toContain('[[tokyo/tokyo-national-museum]] (Tokyo National Museum): closed Day 1 (2026-11-24)');
    expect(response).toContain('2026 hours: Jan 1–Mar 26 06:00–18:00');
    expect(response).not.toContain('https://www.kiyomizudera.or.jp/access.php');
    await expect(reader.invoke({ pages: [] })).rejects.toThrow();
    await expect(reader.invoke({ pages: Array<string>(12).fill('tokyo') })).resolves.toBeDefined();
    await expect(reader.invoke({ pages: Array<string>(13).fill('tokyo') })).rejects.toThrow();
  });

  it('sends a wiki page in full only once per conversation', async () => {
    const model = scripted([
      [callChunk('w1', READ_WIKI, { pages: ['kyoto/arashiyama'] })],
      [callChunk('w2', READ_WIKI, { pages: ['kyoto/arashiyama', 'kyoto/tenryu-ji'] })],
      textChunks('done'),
    ]);
    const events: LoopEvent[] = [];
    for await (const event of streamToolLoop(model, [readWikiTool(loadLibrary(), 'en')], [], [], new AbortController().signal, 10, new Set([READ_WIKI]))) events.push(event);
    const conversation = model.seen[2].map(message => message.text).join('\n');
    expect(conversation.split('Choose the bamboo grove').length - 1).toBe(1);
    expect(model.seen[2].at(-1)?.text).toContain('Wiki page "kyoto/arashiyama" was already returned above.');
    expect(model.seen[2].at(-1)?.text).toContain('# Tenryu-ji');
    expect(events.filter(event => event.type === 'wiki_read')).toEqual([
      { type: 'wiki_read', pages: [{ id: 'kyoto/arashiyama', title: 'Arashiyama' }] },
      { type: 'wiki_read', pages: [{ id: 'kyoto/tenryu-ji', title: 'Tenryu-ji' }] },
    ]);
  });

  it('asks the model to retry a tool call whose arguments are not valid JSON', async () => {
    const model = scripted([
      [callChunk('c1', 'show_results', null, '{"panel": "hotels", "items": [{"source": "c1"}}, "x"]}')],
      [callChunk('c2', 'show_results', { panel: 'hotels', items: [validItem] })],
      textChunks('done'),
    ]);
    const events = await collect(model);
    expect(events.filter((e) => e.type === 'show_results')).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: 'text', delta: 'done' });
    // The broken call is not sent back (the API would reject a ToolMessage for it); a server note is.
    expect(model.seen[1].some((m) => AIMessage.isInstance(m))).toBe(false);
    const note = model.seen[1].at(-1);
    expect(note).toBeInstanceOf(HumanMessage);
    expect(note?.text).toContain('show_results');
  });

  it('streams plain text from a round without tool calls', async () => {
    const events = await collect(scripted([textChunks('你', '好')]));
    expect(events).toEqual([{ type: 'text', delta: '你' }, { type: 'text', delta: '好' }]);
  });

  it('runs tools, reports results, then streams the final text', async () => {
    const model = scripted([[callChunk('c1', 'searchHotels', { city: 'Lisboa' })], textChunks('done')]);
    const events = await collect(model);
    expect(events[0]).toEqual({ type: 'tool_call', name: 'searchHotels', args: { city: 'Lisboa' } });
    expect(events[1]).toMatchObject({
      type: 'tool_results',
      results: [{ callId: 't1', tool: 'searchHotels', args: { city: 'Lisboa' }, isError: false }],
    });
    expect(events.at(-1)).toEqual({ type: 'text', delta: 'done' });
    expect(model.seen[1].at(-1)).toBeInstanceOf(ToolMessage);
  });

  it('discards the narration streamed in a round that ends with tool calls', async () => {
    const narrated = [...textChunks('I will search hotels.'), callChunk('c1', 'searchHotels', { city: 'Lisboa' })];
    const events = await collect(scripted([narrated, textChunks('# Lisbon')]));
    expect(events.map((e) => e.type)).toEqual(['text', 'discard_text', 'tool_call', 'tool_results', 'text']);
    expect(events.at(-1)).toEqual({ type: 'text', delta: '# Lisbon' });
  });

  it.each([
    ['plain text', 'Example notes'],
    ['a long body with JSON-looking text', 'x'.repeat(13_000) + '{"a":1}'],
  ])('runs an unrecorded tool without recording its result (%s)', async (_, output) => {
    const model = scripted([[callChunk('c1', 'read_notes', { names: ['first'] })], textChunks('done')]);
    const events = await collectUnrecorded(model, output);
    expect(events[0]).toEqual({ type: 'tool_call', name: 'read_notes', args: { names: ['first'] } });
    expect(events.some((e) => e.type === 'tool_results')).toBe(false);
    const message = model.seen[1].at(-1);
    expect(message).toBeInstanceOf(ToolMessage);
    expect(message?.content).toBe(output);
  });

  it('shows the model each result with the short source that show_results items must cite', async () => {
    const model = scripted([[callChunk('c1', 'searchHotels', { city: 'Lisboa' })], textChunks('done')]);
    await collect(model);
    const reply = model.seen[1].at(-1) as ToolMessage;
    expect(reply.tool_call_id).toBe('c1');
    expect(JSON.parse(reply.text)).toEqual({
      source: 't1',
      content: '{"hotels":[{"name":"Casa Lisboa"}]}',
      isError: false,
    });
  });

  // Trace d38bf1ad: the model cited call_01_t8cufvYResu8… for call_01_t8cufVYResu8… and every hotel was dropped.
  it('grounds hotels when provider callIds are long and random', async () => {
    const osaka = { ...validItem, source: 't2', title: { original: 'Casa Osaka', translation: null } };
    const model = scripted([
      [callChunk('call_00_Qx4mZ1rT9bWkLp2sYd7Hc3Ea', 'searchHotels', { city: 'Tokyo' })],
      [callChunk('call_01_t8cufVYResu8WeidMg2M5922', 'searchHotels', { city: 'Osaka' })],
      [callChunk('call_02_Jn5vR8sKq2LmXw7Tb4Yp9Ud1', 'show_results', { panel: 'hotels', items: [osaka] })],
      textChunks('done'),
    ]);
    const events = await collect(model);
    const osakaReply = model.seen[2].at(-1) as ToolMessage;
    expect(osakaReply.tool_call_id).toBe('call_01_t8cufVYResu8WeidMg2M5922');
    expect(JSON.parse(osakaReply.text)).toEqual({ source: 't2', content: '{"hotels":[{"name":"Casa Osaka"}]}', isError: false });
    const shown = events.find((e) => e.type === 'show_results');
    expect(shown?.type === 'show_results' && groundResults(shown.input, shown.results)).toEqual({
      panel: 'hotels',
      items: [
        {
          ref: 'r1', id: null, title: { original: 'Casa Osaka', translation: null }, address: null, price: null,
          rating: null, url: null, image: null, details: [], amenities: [], summary: null,
        },
      ],
    });
  });

  it('feeds tool errors back as error results instead of failing', async () => {
    const events = await collect(scripted([[callChunk('c9', 'broken', {})], textChunks('sorry')]));
    expect(events[1]).toMatchObject({ type: 'tool_results', results: [{ callId: 't1', isError: true }] });
  });

  it('emits show_results with the results so far and reports the shown count', async () => {
    const model = scripted([
      [callChunk('c1', 'searchHotels', { city: 'Lisboa' })],
      [callChunk('s1', 'show_results', { panel: 'hotels', items: [validItem] })],
      textChunks('ok'),
    ]);
    const events = await collect(model);
    const shown = events.find((e) => e.type === 'show_results');
    expect(shown).toMatchObject({ type: 'show_results', input: { panel: 'hotels' }, results: [{ callId: 't1' }] });
    const reply = model.seen[2].at(-1) as ToolMessage;
    expect(reply.content).toBe('Shown 1/1.');
  });

  it('shows a stored result and numbers the next search after the retained tail', async () => {
    const stored = ['t3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'].map((callId) => ({
      callId, tool: 'searchHotels', args: {}, content: 'Casa Lisboa', isError: false,
    }));
    const model = scripted([
      [callChunk('s1', 'show_results', { panel: 'hotels', items: [{ ...validItem, source: 't3' }] })],
      [callChunk('c1', 'searchHotels', { city: 'Porto' })],
      textChunks('ok'),
    ]);
    const events = await collect(model, undefined, stored);
    expect(model.seen[1].at(-1)?.content).toBe('Shown 1/1.');
    expect(events.find((e) => e.type === 'tool_results')?.results.map((r) => r.callId))
      .toEqual(['t3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11']);
  });

  it('identifies each dropped item and distinguishes an unknown source from an unmatched title', async () => {
    const model = scripted([
      [callChunk('c1', 'searchHotels', { city: 'Lisboa' })],
      [callChunk('s1', 'show_results', { panel: 'hotels', items: [
        validItem,
        { ...validItem, source: 't9' },
        { ...validItem, title: { original: 'Casa Porto', translation: null } },
      ] })],
      textChunks('ok'),
    ]);
    await collect(model);
    expect(model.seen[2].at(-1)?.content).toBe('Shown 1/3. Item 2: unknown source t9. Item 3: id/title not found in t1.');
  });

  it('feeds invalid show_results arguments back and keeps going', async () => {
    const model = scripted([[callChunk('s1', 'show_results', { panel: 'hotels', items: [{ title: 3 }] })], textChunks('ok')]);
    const events = await collect(model);
    expect(events.some((e) => e.type === 'show_results')).toBe(false);
    expect((model.seen[1].at(-1) as ToolMessage).content).toEqual(expect.stringMatching(/^Invalid show_results arguments/));
    expect(events.at(-1)).toEqual({ type: 'text', delta: 'ok' });
  });

  it('writes the reply in a text-only round once every tool round is used', async () => {
    // A live zh Tokyo→Osaka→Kyoto→Nara draft spent all rounds like this and ended without any text.
    const model = scripted([
      [callChunk('k1', 'read_notes', { names: ['first', 'second', 'third'] })],
      [callChunk('c1', 'searchHotels', { city: '东京' })],
      [callChunk('c2', 'searchHotels', { city: '大阪' })],
      [callChunk('c3', 'searchHotels', { city: '京都' })],
      [callChunk('c4', 'searchHotels', { city: '奈良' })],
      [callChunk('c5', 'searchHotels', { city: '东京' })],
      [callChunk('c6', 'searchHotels', { city: '京都' })],
      [callChunk('w1', 'read_wiki', { pages: ['kyoto'] })],
      [callChunk('w2', 'read_wiki', { pages: ['kyoto/fushimi'] })],
      [callChunk('w3', 'read_wiki', { pages: ['kyoto/tofuku-ji'] })],
      textChunks('## 第1天'),
    ]);
    const events = await collectUnrecorded(model, 'NOTES');
    expect(model.toolChoices).toEqual([...Array<undefined>(10).fill(undefined), 'none']);
    expect(model.seen[MAX_TOOL_ROUNDS].at(-1)).toBeInstanceOf(HumanMessage);
    expect(model.seen[MAX_TOOL_ROUNDS].at(-1)?.text).toContain('No more tool calls');
    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(MAX_TOOL_ROUNDS);
    expect(events.slice(-2)).toEqual([{ type: 'rounds_exhausted' }, { type: 'text', delta: '## 第1天' }]);
  });

  it('does not run tool calls from the text-only round', async () => {
    const model = scripted([[callChunk('c1', 'searchHotels', { city: 'x' })]]);
    const events = await collect(model);
    expect(model.seen).toHaveLength(MAX_TOOL_ROUNDS + 1);
    expect(events.filter((e) => e.type === 'tool_call')).toHaveLength(MAX_TOOL_ROUNDS);
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(collect(scripted([textChunks('x')]), controller.signal)).rejects.toThrow();
  });
});

describe('itinerary lodging searches', () => {
  const provider = tool(async () => '{"hotels":[]}', {
    name: 'mcp_rollingGo_searchHotels', description: 'Search hotels',
    schema: z.object({ place: z.string(), checkInParam: z.object({ checkInDate: z.string(), stayNights: z.number() }) }),
  });
  const search = (place: string, date: string, nights: number) => callChunk(place, provider.name, {
    place, checkInParam: { checkInDate: date, stayNights: nights },
  });
  const show = (id: string) => callChunk(id, 'show_results', { panel: 'hotels', items: [validItem] });
  const signal = new AbortController().signal;

  async function run(model: StreamingModel, task: 'itinerary' | 'revise' | 'answer' = 'itinerary') {
    const events: LoopEvent[] = [];
    for await (const event of streamToolLoop(model, [provider, rawTool('wiki notes')], [], [], signal,
      MAX_TOOL_ROUNDS, new Set(['read_notes']), [], { task, departureDate: '2026-12-01', returnDate: '2026-12-04' })) events.push(event);
    return events;
  }

  it('emits lodging events for every hotel search, including narrower retries, and puts the final plan on every show_results reply', async () => {
    const model = scripted([
      [search('Osaka', '2026-12-03', 1)], [search('Kyoto', '2026-12-01', 1)], [search('Kyoto Station', '2026-12-01', 2)],
      [show('show1')], [show('show2')], textChunks('draft'),
    ]);
    const events = (await run(model)).filter(event => event.type === 'lodging');
    expect(events).toEqual([
      { type: 'lodging', args: { place: 'Osaka', checkInParam: { checkInDate: '2026-12-03', stayNights: 1 } } },
      { type: 'lodging', args: { place: 'Kyoto', checkInParam: { checkInDate: '2026-12-01', stayNights: 1 } } },
      { type: 'lodging', args: { place: 'Kyoto Station', checkInParam: { checkInDate: '2026-12-01', stayNights: 2 } } },
    ]);
    for (const messages of model.seen.slice(0, 4)) expect(messages.some(m => m.text.includes('[Server note'))).toBe(false);
    const firstShow = model.seen[4].at(-1);
    expect(firstShow).toBeInstanceOf(ToolMessage);
    expect(firstShow?.text).toContain('Shown 0/1');
    expect(firstShow?.text).toContain('Day 1, Day 2 end in Kyoto; Day 3 ends in Osaka');
    const noted = model.seen[5].filter(m => m.text.includes('[Server note'));
    expect(noted).toHaveLength(2);
    expect(noted[0]).toBe(firstShow);
    expect(noted[1]).toBeInstanceOf(ToolMessage);
    expect(noted[1].text).toContain('Shown 0/1');
  });

  it('waits until show_results to inject the server note so mid-loop wiki rounds do not lock an early search', async () => {
    const notes = [callChunk('read', 'read_notes', { names: ['notes'] })];
    const model = scripted([[search('Tokyo', '2026-12-01', 1)], notes, [show('show')], textChunks('draft')]);
    await run(model);
    expect(model.seen[1].some(m => m.text.includes('[Server note'))).toBe(false);
    expect(model.seen[2].some(m => m.text.includes('[Server note'))).toBe(false);
    const noted = model.seen[3].filter(m => m.text.includes('[Server note'));
    expect(noted).toHaveLength(1);
    expect(noted[0]).toBeInstanceOf(ToolMessage);
  });

  it('rejects out-of-bounds hotel search dates before emitting tool_call and drops superseded city sources in show_results', async () => {
    const model = scripted([
      [search('Tokyo', '2026-11-30', 2)],
      [search('Kyoto', '2026-12-01', 3)],
      [search('Osaka', '2026-12-01', 3)],
      [show('show')],
      textChunks('draft'),
    ]);
    const events = await run(model);
    expect(events.filter(e => e.type === 'tool_call').map(e => e.args)).toEqual([
      { place: 'Kyoto', checkInParam: { checkInDate: '2026-12-01', stayNights: 3 } },
      { place: 'Osaka', checkInParam: { checkInDate: '2026-12-01', stayNights: 3 } },
    ]);
    expect(model.seen[1].at(-1)?.text).toContain('departureDate 2026-12-01');
    expect(model.seen[4].at(-1)?.text).toContain('source t1 was superseded by a newer stay search');
  });

  it.each(['answer', 'revise'] as const)('keeps a %s hotel search out of the lodging plan', async task => {
    const model = scripted([[search('Tokyo', '2026-12-01', 1)], [show('show')], textChunks('done')]);
    const events = await run(model, task);
    expect(events.map(e => e.type)).toEqual(['tool_call', 'tool_results', 'show_results', 'text']);
    expect(model.seen[2].some(m => m.text.includes('[Server note'))).toBe(false);
  });

  it('allows ad-hoc hotel searches outside trip dates on answer turns', async () => {
    const model = scripted([[search('Tokyo', '2026-12-20', 2)], textChunks('done')]);
    const events = await run(model, 'answer');
    expect(events.filter(e => e.type === 'tool_call')).toHaveLength(1);
  });

  it('leaves an itinerary without lodging when the search has no check-in or returns a tool error', async () => {
    const model = scripted([[callChunk('bad', provider.name, { place: 'Tokyo' })], [show('show')], textChunks('done')]);
    const events = await run(model);
    expect(events.map(e => e.type)).toEqual(['tool_call', 'tool_results', 'show_results', 'text']);
    expect(model.seen[2].some(m => m.text.includes('[Server note'))).toBe(false);

    const failingProvider = tool(async () => ({ content: 'MCP down', isError: true }), {
      name: 'mcp_rollingGo_searchHotels', description: 'Search hotels',
      schema: z.object({ place: z.string(), checkInParam: z.object({ checkInDate: z.string(), stayNights: z.number() }) }),
    });
    const failedEvents: LoopEvent[] = [];
    const failedModel = scripted([[search('Tokyo', '2026-12-01', 3)], [show('show')], textChunks('done')]);
    for await (const event of streamToolLoop(failedModel, [failingProvider], [], [], signal,
      MAX_TOOL_ROUNDS, new Set(), [], { task: 'itinerary', departureDate: '2026-12-01', returnDate: '2026-12-04' })) failedEvents.push(event);
    expect(failedEvents.some(e => e.type === 'lodging')).toBe(false);
  });

  it('runs multiple independent tool calls in the same round concurrently while preserving result order', async () => {
    let active = 0;
    let maxActive = 0;
    const slowSearch = tool(
      async ({ place }: { place: string }) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return JSON.stringify({ hotels: [{ name: `Hotel ${place}` }] });
      },
      { name: 'mcp_rollingGo_searchHotels', description: 'Search', schema: z.object({ place: z.string(), checkInParam: z.object({ checkInDate: z.string(), stayNights: z.number() }) }) },
    );
    const model = scripted([
      [
        new AIMessageChunk({
          content: '',
          tool_call_chunks: [
            { id: 'c1', name: slowSearch.name, args: JSON.stringify({ place: 'Tokyo', checkInParam: { checkInDate: '2026-12-01', stayNights: 2 } }), index: 0, type: 'tool_call_chunk' },
            { id: 'c2', name: slowSearch.name, args: JSON.stringify({ place: 'Osaka', checkInParam: { checkInDate: '2026-12-03', stayNights: 1 } }), index: 1, type: 'tool_call_chunk' },
          ],
        }),
      ],
      textChunks('done'),
    ]);
    const events: LoopEvent[] = [];
    for await (const e of streamToolLoop(model, [slowSearch], [], [], signal, MAX_TOOL_ROUNDS, new Set(), [], {
      task: 'itinerary', departureDate: '2026-12-01', returnDate: '2026-12-04',
    })) {
      events.push(e);
    }
    expect(maxActive).toBe(2);
    const results = events.filter((e) => e.type === 'tool_results').at(-1);
    expect(results?.type === 'tool_results' && results.results.map((r) => [r.callId, r.args.place])).toEqual([
      ['t1', 'Tokyo'],
      ['t2', 'Osaka'],
    ]);
  });
});
