import type { Todo } from '@autix/contracts';
import type { PlanDay } from '../../src/trip/itinerary.js';
import type { ExtractDaysEntry, Score } from '../schemas.js';
import { TRAVEL_LEG } from '../travel-leg.js';

type ExpectedStop = Exclude<ExtractDaysEntry['expected']['days'][number]['stops'][number], string>;
type ActualStop = PlanDay['stops'][number];

export function gradeExtractDays(
  actual: Pick<PlanDay, 'stops' | 'stayRef'>[],
  expected: ExtractDaysEntry['expected'],
  actualBrief?: { tip: string | null; todos: Todo[] },
): Score[] {
  const count = Math.max(actual.length, expected.days.length);
  const positions = Array.from({ length: count }, (_, i) => ({ actual: actual[i], expected: expected.days[i] }));
  const pairs: { actual: ActualStop | undefined; expected: ExpectedStop }[] = [];
  const f1 = positions.map(({ actual: day, expected: target }) => {
    const targets = target?.stops.map((stop) => typeof stop === 'string' ? { name: stop } : stop) ?? [];
    const names = new Map<string, ActualStop>();
    for (const stop of day?.stops ?? []) {
      const key = normalizeName(stop.name);
      if (!names.has(key)) names.set(key, stop);
    }
    const labels = [...new Set(targets.map((stop) => normalizeName(stop.name)))];
    const unmatched = [...labels];
    const matches = new Map<string, ActualStop>();
    for (const [name, stop] of names) {
      const exact = unmatched.indexOf(name);
      const i = exact >= 0 ? exact : unmatched.findIndex((label) => label.includes(name) || name.includes(label));
      if (i < 0) continue;
      matches.set(unmatched[i], stop);
      unmatched.splice(i, 1);
    }
    for (const stop of targets) {
      const key = normalizeName(stop.name);
      pairs.push({ actual: matches.get(key), expected: stop });
      matches.delete(key);
    }
    if (!day || !target) return 0;
    const matched = labels.length - unmatched.length;
    return names.size + labels.length ? 2 * matched / (names.size + labels.length) : 1;
  });
  const fields = (['hours', 'closes', 'transit'] as const).flatMap((field): Score[] => {
    const specified = pairs.filter((pair) => pair.expected[field] !== undefined);
    if (!specified.length) return [];
    const correct = specified.filter(({ actual: stop, expected: target }) => {
      if (!stop) return false;
      const value = target[field]!;
      if (value === null || field === 'closes') return stop[field] === value;
      if (stop[field] === null) return false;
      return field === 'hours' ? matchesHours(stop[field], value) : matchesTransit(stop[field], value);
    }).length;
    return [{ name: `${field}_acc`, value: correct / specified.length }];
  });
  return [
    { name: 'day_count_exact', value: Number(actual.length === expected.days.length) },
    { name: 'stop_f1', value: count ? f1.reduce((sum, value) => sum + value, 0) / count : 1 },
    { name: 'stay_ref_acc', value: count ? positions.filter(({ actual: day, expected: target }) => day && target && day.stayRef === target.stayRef).length / count : 1 },
    { name: 'leg_as_stop', value: actual.flatMap((day) => day.stops).filter((stop) => TRAVEL_LEG.test(stop.name)).length },
    ...fields,
    ...(expected.brief ? [
      { name: 'brief_tip_match', value: Number(Boolean(actualBrief) && Boolean(actualBrief?.tip?.trim()) === expected.brief.hasTip) },
      { name: 'brief_todos_ok', value: Number(Boolean(actualBrief)
        && actualBrief!.todos.length >= expected.brief.minTodos && actualBrief!.todos.length <= expected.brief.maxTodos
        && (expected.brief.requiredKinds ?? []).every((kind) => actualBrief!.todos.some((todo) => todo.kind === kind))) },
    ] : []),
  ];
}

function hoursKey(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\b(\d{1,2}):(\d{2})\b/g, (_, hour: string, minute: string) => `${hour.padStart(2, '0')}:${minute}`).replace(/\s/gu, '');
}

function matchesHours(actual: string, expected: string): boolean {
  const times = expected.match(/\b\d{1,2}:\d{2}\b/g);
  const actualKey = hoursKey(actual);
  if (times) return times.every((time) => actualKey.includes(hoursKey(time)));
  const expectedKey = hoursKey(expected);
  return actualKey.includes(expectedKey) || expectedKey.includes(actualKey);
}

const TRANSIT_MODES = [
  /walk|步行|徒步/i,
  /subway|metro|地铁/i,
  /train|rail|jr|电车|列车|火车/i,
  /bus|公交|巴士/i,
  /taxi|出租车|打车/i,
  /shinkansen|新干线/i,
  /ferry|船/i,
];

function matchesTransit(actual: string, expected: string): boolean {
  const modes = TRANSIT_MODES.filter((mode) => mode.test(expected));
  if (modes.length) return modes.some((mode) => mode.test(actual));
  const actualKey = hoursKey(actual);
  const expectedKey = hoursKey(expected);
  return actualKey.includes(expectedKey) || expectedKey.includes(actualKey);
}

function normalizeName(name: string): string {
  // Unicode punctuation covers CJK and mathematical brackets; repeat for nesting.
  const normalized = name.normalize('NFKC');
  const stripped = normalized.replace(/\p{Ps}[^\p{Ps}\p{Pe}]*\p{Pe}|<[^<>]*>/gu, '');
  return stripped !== normalized ? normalizeName(stripped) : stripped.replace(/\s/gu, '').toLowerCase();
}
