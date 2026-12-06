import { z } from 'zod';
import { isPublicHoliday, shiftIsoDate, weekdayOf } from './dates.js';
import { nameKey, pageNames } from './names.js';
import type { WikiPage } from './page.js';

const WeekdaySchema = z.enum(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const MonthDaySchema = z.string().regex(/^(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/);
const IsoDateSchema = z.string().date();

export const ClosedSchema = z.object({
  dates: z.array(IsoDateSchema).default([]),
  ranges: z.array(z.object({ from: IsoDateSchema, to: IsoDateSchema }).strict()).default([]),
  annual: z.array(z.object({ from: MonthDaySchema, to: MonthDaySchema }).strict()).default([]),
  weekdays: z.array(z.object({
    day: WeekdaySchema,
    onHoliday: z.enum(['stay', 'open', 'next_day', 'next_weekday']).default('stay'),
  }).strict()).default([]),
  openDates: z.array(IsoDateSchema).default([]),
}).strict();

type ClosedRule = z.infer<typeof ClosedSchema>;
export type ClosedTripDay = { day: number; date: string };
export type ClosedStopViolation = {
  dayIndex: number;
  date: string;
  stopName: string;
  pageId: string;
  placeTitle: string;
};

export function isClosedOn(closed: ClosedRule | undefined, isoDate: string): boolean {
  if (!closed) return false;
  if (closed.openDates.includes(isoDate)) return false;
  if (closed.dates.includes(isoDate)) return true;
  if (closed.ranges.some(({ from, to }) => isoDate >= from && isoDate <= to)) return true;
  const mmdd = isoDate.slice(5);
  if (closed.annual.some(({ from, to }) => (from <= to ? mmdd >= from && mmdd <= to : mmdd >= from || mmdd <= to))) return true;
  return closed.weekdays.some((rule) => matchesWeekdayRule(rule, isoDate));
}

function matchesWeekdayRule(rule: ClosedRule['weekdays'][number], isoDate: string): boolean {
  const dow = weekdayOf(isoDate);
  if (dow === rule.day) return rule.onHoliday === 'stay' || !isPublicHoliday(isoDate);
  if (rule.onHoliday === 'next_day') {
    const yesterday = shiftIsoDate(isoDate, -1);
    return weekdayOf(yesterday) === rule.day && isPublicHoliday(yesterday);
  }
  if (rule.onHoliday !== 'next_weekday') return false;
  if (isPublicHoliday(isoDate) || dow === 'Sat' || dow === 'Sun') return false;
  for (let offset = 1; offset <= 7; offset++) {
    const prev = shiftIsoDate(isoDate, -offset);
    const prevDow = weekdayOf(prev);
    const prevHoliday = isPublicHoliday(prev);
    if (!prevHoliday && prevDow !== 'Sat' && prevDow !== 'Sun') return false;
    if (prevDow === rule.day && prevHoliday) return true;
  }
  return false;
}

export function closedDaysOnTrip(closed: ClosedRule | undefined, dates: readonly string[]): ClosedTripDay[] {
  if (!closed || !dates.length) return [];
  const out: ClosedTripDay[] = [];
  for (const [index, date] of dates.entries()) {
    if (isClosedOn(closed, date)) out.push({ day: index + 1, date });
  }
  return out;
}

export function formatClosedDays(days: readonly ClosedTripDay[]): string {
  return days.map(({ day, date }) => `Day ${day} (${date})`).join(', ');
}

type PlacePage = Extract<WikiPage, { type: 'place' }>;
const placeLookupCache = new WeakMap<ReadonlyMap<string, WikiPage>, ReadonlyMap<string, PlacePage>>();

function placeLookup(library: ReadonlyMap<string, WikiPage>): ReadonlyMap<string, PlacePage> {
  const cached = placeLookupCache.get(library);
  if (cached) return cached;
  const byKey = new Map<string, PlacePage>();
  for (const page of library.values()) {
    if (page.type !== 'place' || !page.closed) continue;
    for (const alias of pageNames(page)) byKey.set(nameKey(alias), page);
  }
  placeLookupCache.set(library, byKey);
  return byKey;
}

function matchClosedPlace(name: string, isoDate: string, byKey: ReadonlyMap<string, PlacePage>): PlacePage | null {
  const key = nameKey(name);
  if (!key) return null;
  const page = byKey.get(key) ?? byKey.get(nameKey(name.replace(/\([^)]*\)|（[^）]*）/g, '')));
  if (!page || !isClosedOn(page.closed, isoDate)) return null;
  return page;
}

export function findClosedStops(
  days: readonly { stops: readonly { name: string }[] }[],
  departureDate: string | undefined,
  library: ReadonlyMap<string, WikiPage>,
): ClosedStopViolation[] {
  if (!departureDate) return [];
  const byKey = placeLookup(library);
  const violations: ClosedStopViolation[] = [];
  for (const [dayIndex, day] of days.entries()) {
    const date = shiftIsoDate(departureDate, dayIndex);
    const seen = new Set<string>();
    for (const stop of day.stops) {
      const page = matchClosedPlace(stop.name, date, byKey);
      if (!page || seen.has(page.id)) continue;
      seen.add(page.id);
      violations.push({ dayIndex, date, stopName: stop.name, pageId: page.id, placeTitle: page.title });
    }
  }
  return violations;
}

const DAY_PREFIX = /^[#*\s]*(?:Day\s*\d+|第\s*\d+\s*天)[\s|｜:：*]*/i;
const PACE_SUFFIX = /\s*(?:\((?:light|standard|tiring)\)|（(?:轻松|标准|较累)）)\s*$/i;
const SKIP_TIMELINE_LINE = /^(?:备选|Alternatives?|Tonight|今晚(?:住宿)?|住宿)\s*[:：]/i;
const BULLET_TIME_PREFIX = /^[-*+]\s*(?:\d{1,2}:\d{2}(?:\s*[–-]\s*\d{1,2}:\d{2})?\s*|(?:Morning|Afternoon|Evening|上午|中午|下午|傍晚|晚上)\s*[:：]?\s*)?/i;

export function findClosedPlacesInDay(
  title: string,
  body: string,
  isoDate: string,
  library: ReadonlyMap<string, WikiPage>,
): { pageId: string; placeTitle: string; matchedText: string }[] {
  const byKey = placeLookup(library);
  const candidates: string[] = [];
  const heading = title.replace(DAY_PREFIX, '').replace(PACE_SUFFIX, '');
  for (const segment of heading.split(/[·・、,/|｜]/)) candidates.push(segment);
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!/^[-*+]\s/.test(line)) continue;
    const stripped = line.replace(/\*\*/g, '').replace(BULLET_TIME_PREFIX, '');
    if (SKIP_TIMELINE_LINE.test(stripped)) continue;
    const lead = stripped.split(/[:：(（]/)[0];
    for (const segment of lead.split(/[·・、,/→]/)) candidates.push(segment.replace(/\s+by\s+.+$/i, ''));
  }
  const seen = new Set<string>();
  const hits: { pageId: string; placeTitle: string; matchedText: string }[] = [];
  for (const candidate of candidates) {
    const page = matchClosedPlace(candidate, isoDate, byKey);
    if (!page || seen.has(page.id)) continue;
    seen.add(page.id);
    hits.push({ pageId: page.id, placeTitle: page.title, matchedText: candidate.trim() });
  }
  return hits;
}
