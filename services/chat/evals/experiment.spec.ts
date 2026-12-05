import { FakeTripLlm } from '../src/trip/fake-llm.js';
import { getLlmTotals } from '../src/observability/trace-context.js';
import { executeItem, runName } from './experiment.js';
import type { ClassifyEntry, ExtractDaysEntry } from './schemas.js';
import { ItineraryEntrySchema } from './schemas.js';
import { gradeLiveAssertions } from './evaluators/itinerary.js';

const entry: ClassifyEntry = {
  id: 'cls-zh-partial-01', category: 'partial', locale: 'zh', today: '2026-10-30',
  state: { stage: 'idle', requirements: {} }, history: [{ role: 'assistant', text: '想去哪里？' }], text: '去杭州',
  expected: { intent: 'plan', patch: { destination: '杭州' }, clarifyField: null },
};

it('runs a real fake-LLM classify task through grading and metering', async () => {
  const result = await executeItem(entry, new FakeTripLlm());
  expect(result.output).toEqual({
    intent: 'plan', locale: 'zh', clarify: null, revise: null,
    patch: { destination: '杭州', tripType: null, departureDate: null, returnDate: null, travelers: null, preferences: null, budget: null, budgetCurrency: null },
  });
  expect(result.scores).toContainEqual({ name: 'patch_exact', value: 1 });
  expect(result.scores).toContainEqual({ name: 'input_tokens', value: 0 });
  expect(result.scores).toContainEqual({ name: 'cost_usd', value: 0 });
  expect(result.scores.find((score) => score.name === 'latency_ms')?.value).toBeGreaterThanOrEqual(0);
});

it('waits for in-flight metering before reading totals', async () => {
  const llm = new FakeTripLlm();
  const classify = llm.classify.bind(llm);
  vi.spyOn(llm, 'classify').mockImplementation(async (input) => {
    const totals = getLlmTotals()!;
    totals.beginCall();
    setTimeout(() => {
      totals.add({ inputTokens: 12, cachedInputTokens: 0, outputTokens: 4, costUsd: 0.03, usageSource: 'provider' });
      totals.endCall();
    }, 5);
    return classify(input);
  });
  const result = await executeItem(entry, llm);
  expect(result.scores).toContainEqual({ name: 'input_tokens', value: 12 });
  expect(result.scores).toContainEqual({ name: 'output_tokens', value: 4 });
  expect(result.scores).toContainEqual({ name: 'cost_usd', value: 0.03 });
});

it('keeps a failed task as a zero-scored item with its error', async () => {
  const llm = new FakeTripLlm();
  vi.spyOn(llm, 'classify').mockRejectedValue(new Error('Failed to parse'));
  const result = await executeItem(entry, llm);
  expect(result).toMatchObject({ id: 'cls-zh-partial-01', output: null, error: 'Failed to parse' });
  expect(result.scores.slice(0, 5)).toEqual([
    { name: 'intent_acc', value: 0 }, { name: 'patch_exact', value: 0 },
    { name: 'patch_field_destination', value: 0 }, { name: 'clarify_match', value: 0 },
    { name: 'task_error', value: 1 },
  ]);
  expect(result.scores.some((score) => score.name === 'revise_exact')).toBe(false);
});

it('emits zero revise_exact for failed classify entries only when expected.revise is defined', async () => {
  const llm = new FakeTripLlm();
  vi.spyOn(llm, 'classify').mockRejectedValue(new Error('Failed to parse'));

  const withTarget: ClassifyEntry = {
    ...entry,
    id: 'cls-zh-revise-01',
    state: { stage: 'review', requirements: { destination: '杭州' }, preamble: '# 杭州行程' },
    expected: { intent: 'revise', patch: {}, clarifyField: null, revise: { days: [2], hotel: false, hotelDays: [] } },
  };
  const failedTarget = await executeItem(withTarget, llm);
  expect(failedTarget.scores).toContainEqual({ name: 'revise_exact', value: 0 });

  const withNull: ClassifyEntry = {
    ...withTarget,
    id: 'cls-zh-revise-02',
    expected: { intent: 'chat', patch: {}, clarifyField: null, revise: null },
  };
  const failedNull = await executeItem(withNull, llm);
  expect(failedNull.scores).toContainEqual({ name: 'revise_exact', value: 0 });

  const withoutRevise = await executeItem(entry, llm);
  expect(withoutRevise.scores.some((score) => score.name === 'revise_exact')).toBe(false);
});

it('persists structured stops, stays and brief from fake extraction', async () => {
  const extraction: ExtractDaysEntry = {
    id: 'ext-zh-01', category: 'single_city', locale: 'zh', today: '2026-10-30',
    draft: '## 杭州行程草稿\n\n**第 1 天 | 杭州市区漫步**', stays: null,
    expected: { days: [{ stops: ['杭州市区漫步'], stayRef: null }] },
  };
  const result = await executeItem(extraction, new FakeTripLlm());
  expect(result.output).toEqual({
    days: [{ stops: [{ name: '杭州市区漫步', hours: null, closes: null, transit: null }], stayRef: null }],
    brief: { tip: null, todos: [] },
  });
  expect(result.scores).toContainEqual({ name: 'stop_f1', value: 1 });
});

it('names clean and dirty tagged trials', () => {
  expect(runName('classify', 'abc1234', false, undefined, 1)).toBe('classify@abc1234#1');
  expect(runName('extract-days', 'abc1234', true, 'test', 3)).toBe('extract-days@abc1234-dirty-test#3');
});

const extraction: ExtractDaysEntry = {
  id: 'ext-en-fields', category: 'fields', locale: 'en', today: '2026-10-30', stays: null,
  draft: '# Plan\nTip: Travel early\n**Stays**: Ignore this stay\n\n## Day 1 | Park\nVisit Park',
  expected: {
    days: [{ stops: [{ name: 'Park', hours: '9:00-17:00', closes: '17:00', transit: 'walk' }], stayRef: null }],
    brief: { hasTip: true, minTodos: 1, maxTodos: 1, requiredKinds: ['tickets'] },
  },
};

it('extracts stops and a stay-stripped brief concurrently and grades structured output', async () => {
  const llm = new FakeTripLlm();
  const stops = [{ name: 'Park', note: null, time: null, hours: '09:00-17:00', closes: '17:00', transit: 'walk' }];
  const brief = { tip: 'Travel early', todos: [{ kind: 'tickets' as const, title: 'Book Park', note: null }] };
  const resolvers: ((value: typeof stops) => void)[] = [];
  vi.spyOn(llm, 'extractStops').mockImplementation(() => new Promise((resolve) => { resolvers.push(resolve); }));
  const extractBrief = vi.spyOn(llm, 'extractBrief').mockImplementation(async () => {
    resolvers[0](stops);
    return brief;
  });
  const result = await executeItem(extraction, llm);
  expect(extractBrief).toHaveBeenCalledWith('# Plan\nTip: Travel early', 'en', expect.any(AbortSignal));
  expect(result.output).toEqual({ days: [{ stops: [{ name: 'Park', hours: '09:00-17:00', closes: '17:00', transit: 'walk' }], stayRef: null }], brief });
  for (const name of ['hours_acc', 'closes_acc', 'transit_acc', 'brief_tip_match', 'brief_todos_ok']) {
    expect(result.scores).toContainEqual({ name, value: 1 });
  }
});

it.each(['extractStops', 'extractBrief'] as const)('zero-scores all requested accuracy metrics when %s fails', async (method) => {
  const llm = new FakeTripLlm();
  vi.spyOn(llm, method).mockRejectedValue(new Error('Extraction failed'));
  const result = await executeItem(extraction, llm);
  expect(result.output).toBeNull();
  expect(result.error).toBe('Extraction failed');
  expect(result.scores.slice(0, 8)).toEqual([
    { name: 'day_count_exact', value: 0 }, { name: 'stop_f1', value: 0 }, { name: 'stay_ref_acc', value: 0 },
    { name: 'hours_acc', value: 0 }, { name: 'closes_acc', value: 0 }, { name: 'transit_acc', value: 0 },
    { name: 'brief_tip_match', value: 0 }, { name: 'brief_todos_ok', value: 0 },
  ]);
  expect(result.scores.some((score) => score.name === 'leg_as_stop')).toBe(false);
});

it('omits unrequested failed metrics while counting explicit null expectations', async () => {
  const llm = new FakeTripLlm();
  vi.spyOn(llm, 'extractStops').mockRejectedValue(new Error('Extraction failed'));
  const result = await executeItem({ ...extraction, expected: { days: [{ stops: ['Legacy', { name: 'Park', hours: null }], stayRef: null }] } }, llm);
  expect(result.scores.slice(0, 5)).toEqual([
    { name: 'day_count_exact', value: 0 }, { name: 'stop_f1', value: 0 }, { name: 'stay_ref_acc', value: 0 },
    { name: 'hours_acc', value: 0 }, { name: 'task_error', value: 1 },
  ]);
  expect(result.scores.some((score) => ['closes_acc', 'transit_acc', 'brief_tip_match', 'brief_todos_ok'].includes(score.name))).toBe(false);
});

it('keeps failed L3 assertions in the live accuracy denominator', async () => {
  const llm = new FakeTripLlm();
  vi.spyOn(llm, 'classify').mockRejectedValue(new Error('classifier failed'));
  const item = ItineraryEntrySchema.parse({ id: 'l3-en-family', today: '2026-10-30', locale: 'en', text: 'Family Osaka trip', history: [], expected: { effect: 'itinerary', nights: 2 }, must: ['Family pacing'] });
  const failed = await executeItem(item, llm);
  expect(failed.scores).toContainEqual({ name: 'live_assertion_count', value: 6 });
  expect(gradeLiveAssertions([...failed.scores, { name: 'live_assertion_count', value: 6 }, { name: 'live_assertion_passed', value: 6 }])).toEqual([{ name: 'live_assertion_accuracy', value: 0.5 }]);
});
