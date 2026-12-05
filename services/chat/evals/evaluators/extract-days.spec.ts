import type { PlanDay } from '../../src/trip/itinerary.js';
import { gradeExtractDays } from './extract-days.js';

const day = (names: string[], stayRef: string | null = null): PlanDay => ({
  title: 'Day 1', body: '', stops: names.map((name) => ({ name, note: null, time: null, hours: null, closes: null, transit: null })), stayRef,
});

it('normalizes width, whitespace, case and bracketed names', () => {
  expect(gradeExtractDays([day([' ＫＹＯＴＯ （京都）', 'Temple【本堂】', 'Park [West]', 'Gate〈南〉', 'Garden⟨East⟩', 'Tower（Main【North】）'])],
    { days: [{ stops: ['kyoto', 'Temple', 'Park', 'Gate', 'Garden', 'Tower'], stayRef: null }] })).toEqual([
    { name: 'day_count_exact', value: 1 }, { name: 'stop_f1', value: 1 },
    { name: 'stay_ref_acc', value: 1 }, { name: 'leg_as_stop', value: 0 },
  ]);
});

it('averages by day position over the longer list and counts travel legs', () => {
  expect(gradeExtractDays([day(['Park', 'Haruka'], 'h1'), day(['Temple'])],
    { days: [{ stops: ['Park', 'Gate'], stayRef: 'h1' }] })).toEqual([
    { name: 'day_count_exact', value: 0 }, { name: 'stop_f1', value: 0.25 },
    { name: 'stay_ref_acc', value: 0.5 }, { name: 'leg_as_stop', value: 1 },
  ]);
});

it('does not match stops on a different day or missing days with null stays', () => {
  expect(gradeExtractDays([day(['A']), day(['B'])], { days: [{ stops: ['B'], stayRef: null }, { stops: ['A'], stayRef: 'h2' }] }))
    .toEqual([{ name: 'day_count_exact', value: 1 }, { name: 'stop_f1', value: 0 }, { name: 'stay_ref_acc', value: 0.5 }, { name: 'leg_as_stop', value: 0 }]);
  expect(gradeExtractDays([], { days: [{ stops: [], stayRef: null }] }))
    .toContainEqual({ name: 'stay_ref_acc', value: 0 });
});

it('matches stops by containment, each label at most once, preferring exact matches', () => {
  expect(gradeExtractDays([day(['新宿御苑外', '涩谷', 'Hotel'])], { days: [{ stops: ['新宿御苑', '涩谷十字路口', '涩谷'], stayRef: null }] }))
    .toContainEqual({ name: 'stop_f1', value: 2 * 2 / 6 });
});

it('treats duplicate normalized stops as a set and empty lists as a match', () => {
  expect(gradeExtractDays([day(['Park', 'park'])], { days: [{ stops: ['park'], stayRef: null }] }))
    .toContainEqual({ name: 'stop_f1', value: 1 });
  expect(gradeExtractDays([], { days: [] })).toEqual([
    { name: 'day_count_exact', value: 1 }, { name: 'stop_f1', value: 1 },
    { name: 'stay_ref_acc', value: 1 }, { name: 'leg_as_stop', value: 0 },
  ]);
});

it.each([
  ['hours', 'Open 9:00–17:00', '09:00-17:00', 1],
  ['hours', '09:00-16:00', '9:00-17:00', 0],
  ['hours', 'Daily daylight hours', 'DAYLIGHT HOURS', 1],
  ['hours', 'Daily', 'Daily daylight hours', 1],
  ['hours', 'Evenings', 'Mornings', 0],
  ['hours', null, null, 1],
  ['hours', '09:00', null, 0],
  ['hours', null, '09:00', 0],
  ['closes', '17:00', '17:00', 1],
  ['closes', '5pm', '17:00', 0],
  ['closes', null, null, 1],
  ['closes', '17:00', null, 0],
  ['closes', null, '17:00', 0],
  ['transit', '徒步 10 分钟', 'walk', 1],
  ['transit', 'metro', '地铁', 1],
  ['transit', 'JR', 'train', 1],
  ['transit', '公交', 'bus', 1],
  ['transit', '打车', 'taxi', 1],
  ['transit', '新干线', 'shinkansen', 1],
  ['transit', '船', 'ferry', 1],
  ['transit', 'taxi', 'walk or subway', 0],
  ['transit', 'metro', 'walk or subway', 1],
  ['transit', 'Cable car to summit', 'CABLE CAR', 1],
  ['transit', 'Cable car', 'Cable car to summit', 1],
  ['transit', 'Gondola', 'Cable car', 0],
  ['transit', null, null, 1],
  ['transit', 'walk', null, 0],
  ['transit', null, 'walk', 0],
] as const)('grades %s actual=%s expected=%s as %s', (field, value, target, score) => {
  const actual = day(['Park']);
  actual.stops[0][field] = value;
  expect(gradeExtractDays([actual], { days: [{ stops: [{ name: 'Park', [field]: target }], stayRef: null }] }))
    .toContainEqual({ name: `${field}_acc`, value: score });
});

it('grades specified fields on matched pairs, preserves first duplicate, and penalizes missing stops and days', () => {
  const actual = day(['Park', 'PARK', 'Temple East']);
  actual.stops[0].hours = '09:00';
  actual.stops[1].hours = '10:00';
  actual.stops[2].transit = 'walk';
  const scores = gradeExtractDays([actual], { days: [
    { stops: ['Extra', { name: 'park', hours: '9:00', closes: null }, { name: 'Temple', transit: '步行' }, { name: 'Missing', hours: null, transit: null }], stayRef: null },
    { stops: [{ name: 'Other day', hours: null, closes: null, transit: null }], stayRef: null },
  ] });
  expect(scores).toContainEqual({ name: 'hours_acc', value: 1 / 3 });
  expect(scores).toContainEqual({ name: 'closes_acc', value: 0.5 });
  expect(scores).toContainEqual({ name: 'transit_acc', value: 1 / 3 });
  expect(scores).toContainEqual({ name: 'stop_f1', value: 1 / 3 });
});

it('prefers exact labels over containment and uses each expected label once', () => {
  const actual = day(['Park', 'Park West']);
  actual.stops[0].hours = '09:00';
  actual.stops[1].hours = '10:00';
  const scores = gradeExtractDays([actual], { days: [{ stops: [
    { name: 'Park West', hours: '10:00' }, { name: 'Park', hours: '09:00' },
  ], stayRef: null }] });
  expect(scores).toContainEqual({ name: 'hours_acc', value: 1 });
  expect(scores).toContainEqual({ name: 'stop_f1', value: 1 });
});

it('omits optional metrics for legacy and unspecified structured expectations', () => {
  expect(gradeExtractDays([day(['Park', 'Temple'])], { days: [{ stops: ['Park', { name: 'Temple' }], stayRef: null }] }))
    .toEqual([
      { name: 'day_count_exact', value: 1 }, { name: 'stop_f1', value: 1 },
      { name: 'stay_ref_acc', value: 1 }, { name: 'leg_as_stop', value: 0 },
    ]);
});

it.each([
  { brief: undefined, hasTip: false, min: 0, max: 0, tip: 0, todos: 0 },
  { brief: { tip: null, todos: [] }, hasTip: false, min: 0, max: 0, tip: 1, todos: 1 },
  { brief: { tip: '  ', todos: [] }, hasTip: true, min: 0, max: 0, tip: 0, todos: 1 },
  { brief: { tip: 'Tip', todos: [] }, hasTip: false, min: 0, max: 0, tip: 0, todos: 1 },
  { brief: { tip: 'Tip', todos: [] }, hasTip: true, min: 1, max: 2, tip: 1, todos: 0 },
  { brief: { tip: null, todos: [{ kind: 'tickets', title: 'Book', note: null }] }, hasTip: false, min: 0, max: 0, tip: 1, todos: 0 },
] as const)('grades brief presence, tip and todo bounds: %j', ({ brief, hasTip, min, max, tip, todos }) => {
  const scores = gradeExtractDays([], { days: [], brief: { hasTip, minTodos: min, maxTodos: max } },
    brief ? { ...brief, todos: [...brief.todos] } : undefined);
  expect(scores).toContainEqual({ name: 'brief_tip_match', value: tip });
  expect(scores).toContainEqual({ name: 'brief_todos_ok', value: todos });
});

it('requires every specified todo kind while allowing additional kinds', () => {
  const expected = { days: [], brief: { hasTip: true, minTodos: 1, maxTodos: 2, requiredKinds: ['tickets', 'reserve'] as const } };
  const target = { ...expected, brief: { ...expected.brief, requiredKinds: [...expected.brief.requiredKinds] } };
  const brief = { tip: 'Tip', todos: [{ kind: 'tickets' as const, title: 'Tickets', note: null }] };
  expect(gradeExtractDays([], target, brief)).toContainEqual({ name: 'brief_todos_ok', value: 0 });
  expect(gradeExtractDays([], target, { ...brief, todos: [...brief.todos, { kind: 'reserve', title: 'Reserve', note: null }] }))
    .toContainEqual({ name: 'brief_todos_ok', value: 1 });
});
