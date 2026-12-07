import fc from 'fast-check';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import { distanceKm, routeMetrics } from '../../evals/evaluators/geography.js';
import { TRAVEL_LEG } from '../../evals/travel-leg.js';
import { ClosedSchema, findClosedPlacesInDay, findClosedStops, isClosedOn } from './closures.js';
import { isPublicHoliday, shiftIsoDate, tripIsoDates, weekdayOf } from './dates.js';
import { loadLibrary } from './library.js';
import { readWikiTool, WikiRead } from './read-tool.js';

const BASE_DATE = '2026-01-01';
const arbOffset = fc.integer({ min: 0, max: 729 });
const arbIsoDate = arbOffset.map((d) => shiftIsoDate(BASE_DATE, d));

describe('knowledge dates & closures property invariants', () => {
  it('shiftIsoDate is invertible and tripIsoDates produces consecutive calendar dates', () => {
    fc.assert(
      fc.property(arbIsoDate, fc.integer({ min: -365, max: 365 }), fc.integer({ min: 0, max: 30 }), (d, k, span) => {
        expect(shiftIsoDate(shiftIsoDate(d, k), -k)).toBe(d);
        const end = shiftIsoDate(d, span);
        const dates = tripIsoDates({ departureDate: d, returnDate: end });
        expect(dates).toHaveLength(span + 1);
        expect(dates[0]).toBe(d);
        expect(dates.at(-1)).toBe(end);
        for (let i = 1; i < dates.length; i++) {
          expect(dates[i]).toBe(shiftIsoDate(dates[i - 1], 1));
        }
      }),
      { numRuns: 150 },
    );
  });

  it('openDates overrides all other closure rules and next_weekday never closes on weekends or holidays', () => {
    const arbWeekday = fc.constantFrom('Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat');
    fc.assert(
      fc.property(arbIsoDate, arbWeekday, (date, day) => {
        const rule = ClosedSchema.parse({
          dates: [date],
          annual: [{ from: '12-28', to: '01-03' }],
          weekdays: [{ day, onHoliday: 'next_weekday' }],
          openDates: [date],
        });
        expect(isClosedOn(rule, date)).toBe(false);

        const weekdayOnly = ClosedSchema.parse({ weekdays: [{ day, onHoliday: 'next_weekday' }] });
        const dow = weekdayOf(date);
        if (dow !== day && (isPublicHoliday(date) || dow === 'Sat' || dow === 'Sun')) {
          expect(isClosedOn(weekdayOnly, date)).toBe(false);
        }
      }),
      { numRuns: 150 },
    );
  });

  it('findClosedPlacesInDay catches bolded time and period prefixes and findClosedStops deduplicates per day', () => {
    const lib = loadLibrary();
    const closedMonday = '2026-04-06';
    fc.assert(
      fc.property(
        fc.constantFrom('09:00', '09:00-11:00', 'Morning:', '上午：', '下午'),
        fc.boolean(),
        (prefix, bold) => {
          const formatted = bold ? `**${prefix}**` : prefix;
          const hits = findClosedPlacesInDay('Day 1 | 东山', `- ${formatted} 京都国立博物馆：参观`, closedMonday, lib);
          expect(hits.some((h) => h.pageId === 'kyoto/kyoto-national-museum')).toBe(true);
        },
      ),
      { numRuns: 30 },
    );
    const dupViolations = findClosedStops(
      [{ stops: [{ name: '京都国立博物馆' }, { name: 'Kyoto National Museum' }] }],
      closedMonday,
      lib,
    );
    expect(dupViolations).toHaveLength(1);
  });

  it('readWikiTool sends each valid page in full at most once per turn', async () => {
    const lib = loadLibrary();
    const ids = [...lib.keys()].slice(0, 12);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(fc.constantFrom(...ids), { minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 5 }),
        async (batches) => {
          const tool = readWikiTool(lib, 'en', ['2026-04-06']);
          const returned = new Set<string>();
          for (const batch of batches) {
            const out = await tool.invoke({ pages: batch });
            expect(out).toBeInstanceOf(WikiRead);
            for (const page of (out as WikiRead).pages) {
              expect(returned.has(page.id)).toBe(false);
              returned.add(page.id);
            }
          }
          expect(returned.size).toBe(new Set(batches.flat()).size);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('readWikiTool accepts up to 12 pages, rejects 13, and skips preloaded IDs', async () => {
    const lib = loadLibrary();
    const ids = [...lib.keys()].slice(0, 13);
    const tool = readWikiTool(lib, 'en', ['2026-04-06'], [ids[0]]);
    const out = await tool.invoke({ pages: ids.slice(0, 12) }) as WikiRead;
    expect(out).toBeInstanceOf(WikiRead);
    expect(out.content).toContain(`Wiki page "${ids[0]}" was already returned above.`);
    expect(out.pages.map((p) => p.id)).toEqual(ids.slice(1, 12));
    await expect(tool.invoke({ pages: ids })).rejects.toThrow();
  });
});

describe('cursor, geography & travel-leg property invariants', () => {
  it('cursor encode/decode round-trips valid timestamps and rejects arbitrary garbage', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 4_000_000_000_000 }).map((ms) => new Date(ms)),
        fc.string({ minLength: 1, maxLength: 64 }),
        (date, id) => {
          const decoded = decodeCursor(encodeCursor(date, id));
          expect(decoded.id).toBe(id);
          expect(decoded.sortKey.getTime()).toBe(date.getTime());
        },
      ),
      { numRuns: 100 },
    );
    fc.assert(
      fc.property(fc.string().filter((s) => !s.startsWith('eyJ')), (garbage) => {
        expect(() => decodeCursor(garbage)).toThrow();
      }),
      { numRuns: 100 },
    );
  });

  it('distanceKm satisfies metric axioms and routeMetrics has detour >= 1 and reversal invariance', () => {
    const arbPoint = fc.record({
      lat: fc.double({ min: 30, max: 45, noNaN: true }),
      lon: fc.double({ min: 130, max: 145, noNaN: true }),
    });
    fc.assert(
      fc.property(arbPoint, arbPoint, arbPoint, fc.array(arbPoint, { minLength: 1, maxLength: 6 }), (a, b, c, stops) => {
        expect(distanceKm(a, a)).toBe(0);
        expect(Math.abs(distanceKm(a, b) - distanceKm(b, a))).toBeLessThan(1e-9);
        expect(distanceKm(a, c)).toBeLessThanOrEqual(distanceKm(a, b) + distanceKm(b, c) + 1e-9);

        const fwd = routeMetrics(a, stops);
        const rev = routeMetrics(a, [...stops].reverse());
        expect(fwd.detour).toBeGreaterThanOrEqual(1 - 1e-9);
        expect(Math.abs(fwd.km - rev.km)).toBeLessThan(1e-6);
      }),
      { numRuns: 80 },
    );
  });

  it('TRAVEL_LEG never false-matches Haruka with alphanumeric suffixes', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9]{1,8}$/), (suffix) => {
        expect(TRAVEL_LEG.test(`Abeno Haruka${suffix} Observatory`)).toBe(false);
        expect(TRAVEL_LEG.test('Take Haruka from KIX')).toBe(true);
      }),
      { numRuns: 80 },
    );
  });
});
