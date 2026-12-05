import { ClassifyEntrySchema, ExtractDaysEntrySchema, ItineraryEntrySchema, ResultSchema, readDataset } from './schemas.js';

const entry = {
  id: 'cls-en-01', category: 'partial', locale: 'en', today: '2026-10-30',
  state: { stage: 'idle', requirements: {} }, history: [], text: 'Just me',
  expected: { intent: 'plan', patch: { travelers: 1 }, clarifyField: null },
};

it('keeps sparse expected patches and validates contract value formats', () => {
  expect(ClassifyEntrySchema.parse(entry).expected.patch).toEqual({ travelers: 1 });
  for (const patch of [{ travelers: 0 }, { travelers: 101 }, { budgetCurrency: 'dollars' }, { departureDate: '2026-02-30' }, { budget: -1 }, { invented: true }]) {
    expect(ClassifyEntrySchema.safeParse({ ...entry, expected: { ...entry.expected, patch } }).success).toBe(false);
  }
  expect(ClassifyEntrySchema.safeParse({ ...entry, today: '2026-02-30' }).success).toBe(false);
});

it('accepts review-stage draft state and expected revise targets, and rejects invalid revise shapes', () => {
  const reviewEntry = {
    ...entry,
    id: 'cls-en-rev-01',
    category: 'revise',
    state: {
      stage: 'review',
      requirements: {
        destination: 'Kyoto',
        tripType: 'couple',
        departureDate: '2026-12-01',
        returnDate: '2026-12-03',
        travelers: 2,
      },
      preamble: '# Kyoto 3-Day Plan',
      days: [{
        title: 'Day 1 | Higashiyama',
        body: '- 09:00 Kiyomizu-dera',
        stops: [{ name: 'Kiyomizu-dera', note: null, time: '09:00' }],
        stayRef: 'h1',
      }],
      lodging: [{ city: 'Kyoto', checkIn: '2026-12-01', nights: 2, refs: ['h1'] }],
      stays: { panel: 'hotels', items: [] },
    },
    text: 'Swap Day 2 and pick a quieter hotel for night 1',
    expected: {
      intent: 'revise',
      patch: {},
      clarifyField: null,
      revise: { days: [2], hotel: true, hotelDays: [1] },
    },
  };

  const parsedTarget = ClassifyEntrySchema.parse(reviewEntry);
  expect(parsedTarget.state.preamble).toBe('# Kyoto 3-Day Plan');
  expect(parsedTarget.state.days).toHaveLength(1);
  expect(parsedTarget.state.lodging).toEqual([{ city: 'Kyoto', checkIn: '2026-12-01', nights: 2, refs: ['h1'] }]);
  expect(parsedTarget.state.stays).toEqual({ panel: 'hotels', items: [] });
  expect(parsedTarget.expected.revise).toEqual({ days: [2], hotel: true, hotelDays: [1] });

  const parsedNull = ClassifyEntrySchema.parse({
    ...reviewEntry,
    expected: { intent: 'chat', patch: {}, clarifyField: null, revise: null },
  });
  expect(parsedNull.expected.revise).toBeNull();

  const parsedLegacy = ClassifyEntrySchema.parse(entry);
  expect(parsedLegacy.state).toEqual({ stage: 'idle', requirements: {} });
  expect(parsedLegacy.expected.revise).toBeUndefined();

  for (const revise of [
    { days: [2] },
    { days: [1.5], hotel: false, hotelDays: [] },
    { days: [], hotel: 'yes', hotelDays: [] },
    { days: [], hotel: false, hotelDays: [], extra: true },
  ]) {
    expect(ClassifyEntrySchema.safeParse({ ...reviewEntry, expected: { ...reviewEntry.expected, revise } }).success).toBe(false);
  }
  expect(ClassifyEntrySchema.safeParse({ ...reviewEntry, state: { ...reviewEntry.state, extra: true } }).success).toBe(false);
});

it('accepts declarative expected lodging rules on itinerary entries and rejects invalid shapes', () => {
  const itinerary = {
    id: 'l3-en-lodging-01',
    today: '2026-10-30',
    locale: 'en',
    text: 'Tokyo 2 nights then Kyoto 3 nights, staying with family on night 1',
    history: [],
    expected: {
      effect: 'itinerary',
      nights: 5,
      lodging: {
        searchedNights: [1, 2, 3, 4],
        splits: [{ city: 'Tokyo', nights: 2 }, { city: 'Kyoto', nights: 3 }],
        requiredCities: ['Tokyo', 'Kyoto'],
        allowedCities: ['Tokyo', 'Kyoto', 'Osaka'],
      },
    },
    must: ['Split stays between Tokyo and Kyoto'],
  };

  expect(ItineraryEntrySchema.parse(itinerary).expected.lodging).toEqual(itinerary.expected.lodging);

  for (const lodging of [
    { searchedNights: [-1] },
    { searchedNights: [1.5] },
    { splits: [{ city: 'Tokyo', nights: -1 }] },
    { splits: [{ city: 'Tokyo', nights: 0 }] },
    { splits: [{ city: 'Tokyo', nights: 2, extra: true }] },
    { unknownKey: true },
  ]) {
    expect(ItineraryEntrySchema.safeParse({ ...itinerary, expected: { ...itinerary.expected, lodging } }).success).toBe(false);
  }
});

it('accepts actual ResultGroup stays and rejects malformed stay input', () => {
  const stays = { panel: 'hotels', items: [] };
  const extraction = { id: 'ext-en-01', category: 'single_city', locale: 'en', today: '2026-10-30', draft: 'Day 1: Park', stays, expected: { days: [{ stops: ['Park'], stayRef: null }] } };
  expect(ExtractDaysEntrySchema.parse(extraction).stays).toEqual(stays);
  expect(ExtractDaysEntrySchema.safeParse({ ...extraction, stays: [] }).success).toBe(false);
});

// readDataset validates every entry and rejects duplicate ids; sizes change as cases are added.
it('validates the checked-in datasets', async () => {
  expect((await readDataset('classify')).length).toBeGreaterThan(0);
  expect((await readDataset('extract-days')).length).toBeGreaterThan(0);
  expect((await readDataset('itinerary')).length).toBeGreaterThan(0);
});

const extraction = {
  id: 'ext-01', category: 'fields', locale: 'en', today: '2026-10-30', draft: 'Day 1', stays: null,
};

it('accepts mixed legacy and structured expected stops with optional nullable fields and a brief', () => {
  const expected = {
    days: [{ stops: ['Park', { name: 'Temple' }, { name: 'Gate', hours: null, closes: '17:00', transit: 'walk' }], stayRef: null }],
    brief: { hasTip: true, minTodos: 0, maxTodos: 3, requiredKinds: ['reserve', 'tickets', 'on_arrival', 'reminder', 'optional'] },
  };
  expect(ExtractDaysEntrySchema.parse({ ...extraction, expected }).expected).toEqual(expected);
});

it.each([
  '', { name: '' }, { name: 'Park', hours: 9 }, { name: 'Park', closes: false },
  { name: 'Park', transit: [] }, { name: 'Park', extra: true },
])('rejects invalid expected stops: %j', (stop) => {
  expect(ExtractDaysEntrySchema.safeParse({ ...extraction, expected: { days: [{ stops: [stop], stayRef: null }] } }).success).toBe(false);
});

it.each([
  { hasTip: 'yes', minTodos: 0, maxTodos: 1 },
  { hasTip: true, minTodos: -1, maxTodos: 1 },
  { hasTip: true, minTodos: 0.5, maxTodos: 1 },
  { hasTip: true, minTodos: 0, maxTodos: -1 },
  { hasTip: true, minTodos: 0, maxTodos: 1.5 },
  { hasTip: true, minTodos: 0 },
  { hasTip: true, minTodos: 0, maxTodos: 1, requiredKinds: ['invented'] },
  { hasTip: true, minTodos: 0, maxTodos: 1, extra: true },
])('rejects invalid brief expectations: %j', (brief) => {
  expect(ExtractDaysEntrySchema.safeParse({ ...extraction, expected: { days: [], brief } }).success).toBe(false);
});

it('validates a single strict structured result shape with contract todos', () => {
  const output = { days: [{ stops: [{ name: 'Park', hours: null, closes: '17:00', transit: 'walk' }], stayRef: null }],
    brief: { tip: null, todos: [{ kind: 'tickets', title: 'Book tickets', note: null }] } };
  const result = (value: unknown) => ({ suite: 'extract-days', runName: 'test', metadata: {}, scores: [], items: [{ id: 'one', category: 'fields', scores: [], output: value }] });
  expect(ResultSchema.parse(result(output)).items[0].output).toEqual(output);
  expect(ResultSchema.safeParse(result(null)).success).toBe(true);
  for (const invalid of [
    output.days, { days: output.days }, { ...output, extra: true },
    { ...output, days: [{ stops: ['Park'], stayRef: null }] },
    { ...output, days: [{ stops: [{ name: 'Park' }], stayRef: null }] },
    { ...output, days: [{ stops: [{ ...output.days[0].stops[0], extra: true }], stayRef: null }] },
    { ...output, days: [{ ...output.days[0], extra: true }] },
    { ...output, brief: { ...output.brief, extra: true } },
    { ...output, brief: { tip: 3, todos: [] } },
    { ...output, brief: { tip: null, todos: [{ kind: 'invented', title: 'Book', note: null }] } },
    { ...output, brief: { tip: null, todos: [{ kind: 'tickets', title: '', note: null }] } },
  ]) expect(ResultSchema.safeParse(result(invalid)).success).toBe(false);
  expect(ExtractDaysEntrySchema.safeParse({ ...extraction, expected: { days: [], extra: true } }).success).toBe(false);
  expect(ExtractDaysEntrySchema.safeParse({ ...extraction, expected: { days: [{ stops: [], stayRef: null, extra: true }] } }).success).toBe(false);
});
