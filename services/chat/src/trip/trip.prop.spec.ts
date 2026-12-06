import { AIMessageChunk, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import type { ResultGroup, ResultItem } from '@autix/contracts';
import fc from 'fast-check';
import { z } from 'zod';
import { compactToolContent, NO_JAPAN_HOTELS_PREFIX } from '../llm/mcp/compact.js';
import { assertAllowed, editTarget, merge, reduce, type Classified } from './commands.js';
import { runEffect } from './effect.js';
import { mergeStays, parseDraft, segments, settledDraft, splice } from './itinerary.js';
import type { TripLlm } from './llm.js';
import {
  assignLodging,
  coveringStay,
  dateAfter,
  isSupersededHotelResult,
  normalizeStayCity,
  recordHotelSearch,
  summarizeStays,
  validateHotelSearch,
  type Lodging,
} from './lodging.js';
import { groundResults, ShowResultsInputSchema, type ToolResult } from './results.js';
import { initialState, readState, toTripView, type TripState } from './state.js';
import { streamToolLoop, type LoopEvent, type StreamingModel } from './tool-loop.js';

const BASE_DATE = '2026-06-01';
const arbDayOffset = fc.integer({ min: 0, max: 25 });
const arbIsoDate = arbDayOffset.map((d) => dateAfter(BASE_DATE, d));
const arbJapanPlace = fc.constantFrom(
  'Tokyo', '东京', 'Shinjuku Tokyo', '浅草', 'Osaka', '大阪', 'Namba, Osaka',
  'Kyoto', '京都', 'Gion Kyoto', 'Nara', '奈良', 'Hakone', '箱根', 'Sapporo', 'Fukuoka',
);

const arbHotelSearch = fc.record({
  place: arbJapanPlace,
  checkInParam: fc.record({
    checkInDate: arbIsoDate,
    stayNights: fc.integer({ min: 1, max: 7 }),
  }),
});

function makeStayItem(ref: string, id: string, original: string, translation: string | null = null): ResultItem {
  return {
    ref, id,
    title: { original, translation },
    address: null, price: null, rating: null, url: null, image: null,
    details: [], amenities: [], summary: null,
  };
}

describe('lodging property invariants', () => {
  it('recordHotelSearch preserves sorted non-overlapping partition and untouched tail refs', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(arbHotelSearch, fc.array(fc.constantFrom('h1', 'h2', 'h3'), { maxLength: 2 })), { minLength: 1, maxLength: 10 }),
        (steps) => {
          let plan: Lodging | null = null;
          for (const [search, newRefs] of steps) {
            const before = plan;
            const next = recordHotelSearch(before, search);
            expect(next).not.toBeNull();
            const p = next!;
            for (let i = 0; i < p.length; i++) {
              expect(p[i].nights).toBeGreaterThanOrEqual(1);
              if (i > 0) expect(dateAfter(p[i - 1].checkIn, p[i - 1].nights) <= p[i].checkIn).toBe(true);
            }
            const { checkInDate, stayNights } = search.checkInParam;
            const newEnd = dateAfter(checkInDate, stayNights);
            const expectedCity = normalizeStayCity(search.place, 'en').toLowerCase();
            for (let i = 0; i < stayNights; i++) {
              const covered = coveringStay(p, dateAfter(checkInDate, i));
              expect(covered).toBeDefined();
              expect(normalizeStayCity(covered!.city, 'en').toLowerCase()).toBe(expectedCity);
            }
            for (const old of before ?? []) {
              for (let i = 0; i < old.nights; i++) {
                const d = dateAfter(old.checkIn, i);
                if (d >= checkInDate && d < newEnd) continue;
                const still = coveringStay(p, d);
                expect(still).toBeDefined();
                expect(normalizeStayCity(still!.city, 'en').toLowerCase()).toBe(normalizeStayCity(old.city, 'en').toLowerCase());
                expect(still!.refs).toEqual(old.refs);
              }
            }
            plan = p.map((s) => (s.checkIn === checkInDate ? { ...s, refs: [...new Set([...s.refs, ...newRefs])] } : s));
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('isSupersededHotelResult holds iff every night is covered by a strictly different city', () => {
    fc.assert(
      fc.property(fc.array(arbHotelSearch, { minLength: 1, maxLength: 6 }), arbHotelSearch, (history, probe) => {
        const plan = history.reduce<Lodging | null>((acc, s) => recordHotelSearch(acc, s) ?? acc, null);
        const probeCity = normalizeStayCity(probe.place, 'en').toLowerCase();
        const allCoveredByOther = Array.from({ length: probe.checkInParam.stayNights }, (_, i) => {
          const stay = plan ? coveringStay(plan, dateAfter(probe.checkInParam.checkInDate, i)) : undefined;
          return stay !== undefined && normalizeStayCity(stay.city, 'en').toLowerCase() !== probeCity;
        }).every(Boolean);
        expect(isSupersededHotelResult(plan, probe)).toBe(allCoveredByOther);
      }),
      { numRuns: 100 },
    );
  });

  it('validateHotelSearch accepts iff stay fits strictly inside multi-day [departureDate, returnDate]', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: 10 }),
        arbHotelSearch,
        (depOff, span, search) => {
          const departureDate = dateAfter(BASE_DATE, depOff);
          const returnDate = dateAfter(departureDate, span);
          const checkIn = search.checkInParam.checkInDate;
          const checkOut = dateAfter(checkIn, search.checkInParam.stayNights);
          const valid = span > 0 && checkIn >= departureDate && checkOut <= returnDate;
          expect(validateHotelSearch(search, { departureDate, returnDate }) === null).toBe(valid);
        },
      ),
      { numRuns: 120 },
    );
  });

  it('summarizeStays conserves totalNights and normalizeStayCity is idempotent per locale', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }),
        fc.array(arbHotelSearch, { maxLength: 5 }),
        fc.constantFrom('en' as const, 'zh' as const),
        (totalNights, searches, locale) => {
          const departureDate = BASE_DATE;
          const returnDate = dateAfter(departureDate, totalNights);
          const plan = searches.reduce<Lodging | null>((acc, s) => recordHotelSearch(acc, s) ?? acc, null) ?? [];
          const summary = summarizeStays(plan, locale, { departureDate, returnDate });
          const sumNights = summary.segments.reduce((acc, seg) => acc + seg.nights, 0);
          expect(sumNights).toBe(totalNights);
          expect(summary.hotelChanges).toBeGreaterThanOrEqual(0);
          for (const s of searches) {
            const once = normalizeStayCity(s.place, locale);
            expect(normalizeStayCity(once, locale)).toBe(once);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('assignLodging assigns one consistent eligible ref per stay and clears departure day', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.array(fc.constantFrom('h1', 'h2', 'h3', null), { minLength: 2, maxLength: 7 }),
        (nights, named) => {
          const departureDate = BASE_DATE;
          const returnDate = dateAfter(departureDate, nights);
          const plan: Lodging = [{ city: 'Kyoto', checkIn: departureDate, nights, refs: ['h1', 'h2'] }];
          const assigned = assignLodging(plan, departureDate, named, returnDate);
          const stayNights = assigned.slice(0, Math.min(nights, named.length));
          if (stayNights.length) {
            expect(new Set(stayNights).size).toBe(1);
            expect(['h1', 'h2']).toContain(stayNights[0]);
          }
          for (let i = nights; i < assigned.length; i++) {
            expect(assigned[i]).toBeNull();
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('grounding & MCP compaction property invariants', () => {
  it('compactToolContent drops non-JP hotels, caps at 10, and flags all-outside-Japan results', () => {
    const arbRawHotel = fc.record({
      hotelId: fc.integer({ min: 1, max: 99999 }),
      name: fc.string({ minLength: 1, maxLength: 30 }),
      areaCode: fc.constantFrom(undefined, 'JP', 'CN', 'US', 'KR'),
      price: fc.record({ hasPrice: fc.boolean(), lowestPrice: fc.integer({ min: 1000, max: 90000 }), currency: fc.constant('JPY') }),
    });
    fc.assert(
      fc.property(fc.array(arbRawHotel, { maxLength: 20 }), (list) => {
        const out = JSON.parse(compactToolContent(JSON.stringify({ message: 'ok', hotelInformationList: list }))) as {
          message: string;
          hotels: { hotelId: number }[];
        };
        const expectedJp = list.filter((h) => h.areaCode === undefined || h.areaCode === 'JP');
        expect(out.hotels.length).toBeLessThanOrEqual(10);
        expect(out.hotels.length).toBe(Math.min(10, expectedJp.length));
        if (list.length > 0 && expectedJp.length === 0) {
          expect(out.message.startsWith(NO_JAPAN_HOTELS_PREFIX)).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('groundResults never trusts model-forged hotel facts and rejects generic substring mismatches', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 9999 }),
        fc.integer({ min: 5000, max: 80000 }),
        fc.integer({ min: 1, max: 99999 }),
        (hotelId, realPrice, forgedPrice) => {
          const content = JSON.stringify({
            hotels: [{
              hotelId,
              name: '京都世纪酒店',
              nameEn: 'Kyoto Century Hotel',
              address: 'Kyoto Station 680',
              starRating: 4.5,
              lowestPrice: `${realPrice} JPY`,
              hotelAmenities: ['Free WiFi', 'Luggage storage'],
              tags: ['Near station'],
              imageUrl: 'https://example.com/real.jpg',
              bookingUrl: 'https://example.com/book',
            }],
          });
          const results: ToolResult[] = [{ callId: 't1', tool: 'searchHotels', args: {}, content, isError: false }];
          const forgedInput = ShowResultsInputSchema.parse({
            panel: 'hotels',
            items: [{
              source: 't1',
              id: String(hotelId),
              title: { original: 'Kyoto Century Hotel', translation: null },
              price: { amount: forgedPrice, currency: 'USD' },
              image: 'https://evil.example.com/fake.jpg',
              amenities: [
                { original: 'Free WiFi', translation: null },
                { original: 'Private Helipad', translation: null },
              ],
              summary: 'Near station',
            }],
          });
          const grounded = groundResults(forgedInput, results);
          expect(grounded.items).toHaveLength(1);
          expect(grounded.items[0].price).toEqual({ amount: realPrice, currency: 'JPY' });
          expect(grounded.items[0].image).toBe('https://example.com/real.jpg');
          expect(grounded.items[0].amenities).toEqual([{ original: 'Free WiFi', translation: null }]);

          const genericBypass = ShowResultsInputSchema.parse({
            panel: 'hotels',
            items: [{ source: 't1', id: String(hotelId), title: { original: 'Hotel', translation: null }, summary: null }],
          });
          expect(groundResults(genericBypass, results).items).toEqual([]);
        },
      ),
      { numRuns: 80 },
    );
  });
});

describe('itinerary property invariants', () => {
  it('parseDraft strips hotels from footer, prefers longest matched translation, and settledDraft is monotonic', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[A-Za-z0-9 ]{3,16}$/), { minLength: 2, maxLength: 6 }),
        (dayTitles) => {
          const stays: ResultGroup = {
            panel: 'hotels',
            items: [
              makeStayItem('h1', '1', 'Hotel Granvia Kyoto Station West Wing', '京都站酒店'),
              makeStayItem('h2', '2', 'Kyoto Station Annex', '京都站酒店别馆'),
            ],
          };
          const md = [
            '# Draft',
            '',
            ...dayTitles.flatMap((title, i) => [
              `## Day ${i + 1} | ${title}`,
              '- 09:00 Sightseeing',
              i < dayTitles.length - 1 ? '- 今晚：京都站酒店别馆' : '',
            ].filter(Boolean)),
            '',
            'All nights at 京都站酒店别馆.',
            '',
            'Prices may change.',
          ].join('\n');
          const full = parseDraft(md, stays);
          expect(full.days).toHaveLength(dayTitles.length);
          for (let i = 0; i < dayTitles.length - 1; i++) expect(full.days[i].stayRef).toBe('h2');
          expect(full.footer).not.toContain('京都站酒店');
          expect(full.footer).toContain('Prices may change.');

          let prevLen = 0;
          for (let cut = 0; cut <= md.length; cut += Math.max(1, Math.floor(md.length / 15))) {
            const partial = settledDraft(md.slice(0, cut), stays);
            expect(partial.days.length).toBeGreaterThanOrEqual(prevLen);
            expect(partial.days.length).toBeLessThanOrEqual(Math.max(0, full.days.length - 1));
            prevLen = partial.days.length;
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('segments partitions [0, n-2], splice preserves untouched day references, and mergeStays onRef only reports kept refs', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('h1', 'h2', null), { minLength: 1, maxLength: 10 }),
        fc.integer({ min: 0, max: 25 }),
        (stayRefs, existingCount) => {
          const days = stayRefs.map((stayRef, i) => ({ title: `Day ${i + 1}`, body: 'b', stops: [], stayRef }));
          const segs = segments({ days });
          const covered = segs.reduce((sum, s) => sum + (s.nights.to - s.nights.from + 1), 0);
          expect(covered).toBe(Math.max(0, days.length - 1));
          for (let i = 1; i < segs.length; i++) {
            expect(segs[i].nights.from).toBe(segs[i - 1].nights.to + 1);
            expect(segs[i].stayRef).not.toBe(segs[i - 1].stayRef);
          }

          const plan = { preamble: 'p', days, footer: '', lodging: null, stays: null };
          const edited = splice(plan, { days: new Map([[0, { title: 'Edited', body: 'x', stops: [] }]]) });
          for (let i = 1; i < days.length; i++) expect(edited.days[i]).toBe(days[i]);

          const initial: ResultGroup = {
            panel: 'hotels',
            items: Array.from({ length: existingCount }, (_, i) => makeStayItem(`h${i + 1}`, String(i + 1), `Hotel ${i + 1}`)),
          };
          const inUse = new Set(initial.items.slice(0, Math.min(20, existingCount)).map((i) => i.ref));
          const incoming: ResultGroup = { panel: 'hotels', items: [makeStayItem('r1', '999', 'Fresh Hotel')] };
          const reported: string[] = [];
          const merged = mergeStays(initial, incoming, inUse, (_c, ref) => reported.push(ref));
          expect(merged.items.length).toBeLessThanOrEqual(20);
          const keptRefs = new Set(merged.items.map((i) => i.ref));
          for (const ref of reported) expect(keptRefs.has(ref)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('commands & state machine property invariants', () => {
  const emptyPatch: Classified['patch'] = {
    destination: null, tripType: null, departureDate: null, returnDate: null,
    travelers: null, preferences: null, budget: null, budgetCurrency: null,
  };

  it('merge always yields valid ordered dates, preserves valid returnDate, and deduplicates changed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 15 }),
        fc.integer({ min: 0, max: 10 }),
        fc.option(arbIsoDate, { nil: null }),
        fc.option(arbIsoDate, { nil: null }),
        (depOff, span, patchDep, patchRet) => {
          const existing = { departureDate: dateAfter(BASE_DATE, depOff), returnDate: dateAfter(BASE_DATE, depOff + span) };
          const { requirements, changed } = merge(existing, { departureDate: patchDep, returnDate: patchRet });
          if (requirements.departureDate && requirements.returnDate) {
            expect(requirements.departureDate <= requirements.returnDate).toBe(true);
          }
          expect(new Set(changed).size).toBe(changed.length);
          if (patchDep === null && patchRet !== null && patchRet < existing.departureDate) {
            expect(requirements.returnDate).toBe(existing.returnDate);
            expect(changed).toEqual([]);
          }
        },
      ),
      { numRuns: 120 },
    );
  });

  it('outsideJapan refusal never creates stage=review with preamble=null or wipes a checked draft', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.constantFrom('review' as const, 'confirmed' as const, 'requirements' as const),
        arbIsoDate,
        fc.integer({ min: 1, max: 5 }),
        (hasDraft, stage, newDep, span) => {
          const s: TripState = {
            ...initialState(2, 'en'),
            stage: hasDraft ? stage : 'requirements',
            checkedDestination: 'Kyoto',
            requirements: {
              destination: 'Kyoto',
              tripType: 'solo',
              departureDate: '2026-06-01',
              returnDate: '2026-06-04',
              travelers: 1,
            },
            preamble: hasDraft ? '# Kyoto' : null,
            days: hasDraft ? [{ title: 'Day 1 | Kyoto', body: '- Walk', stops: [], stayRef: null }] : [],
          };
          const out = reduce(
            s,
            { type: 'message', text: 'Paris' },
            {
              intent: 'plan',
              locale: 'en',
              patch: { ...emptyPatch, destination: 'Paris', departureDate: newDep, returnDate: dateAfter(newDep, span) },
              clarify: null,
              revise: null,
            },
            { destination: 'Paris', japan: null, outside: ['Paris'] },
          );
          expect(out.effect).toBeNull();
          if (out.state.stage === 'review' || out.state.stage === 'confirmed') {
            expect(out.state.preamble).not.toBeNull();
          }
          if (hasDraft) {
            expect(out.state.preamble).toBe('# Kyoto');
          }
        },
      ),
      { numRuns: 80 },
    );
  });

  it('every stayPlan option rendered by toTripView is accepted by assertAllowed choose_stay', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('h1', 'h2', null), { minLength: 2, maxLength: 6 }),
        (stayRefs) => {
          const nights = stayRefs.length - 1;
          const lodging: Lodging = Array.from({ length: nights }, (_, i) => ({
            city: i % 2 === 0 ? 'Kyoto' : 'Osaka',
            checkIn: dateAfter(BASE_DATE, i),
            nights: 1,
            refs: i % 2 === 0 ? ['h1'] : ['h2'],
          }));
          const s: TripState = {
            ...initialState(1, 'en'),
            stage: 'review',
            requirements: {
              destination: 'Kyoto',
              tripType: 'solo',
              departureDate: BASE_DATE,
              returnDate: dateAfter(BASE_DATE, nights),
              travelers: 1,
            },
            preamble: '# Draft',
            days: stayRefs.map((stayRef, i) => ({
              title: `Day ${i + 1}`,
              body: '',
              stops: [
                { name: 'A', note: null, time: '20:00', hours: '17:00-02:00', closes: '02:00', transit: 'walk' },
                { name: 'B', note: null, time: '21:00', hours: null, closes: null, transit: 'bus' },
              ],
              stayRef,
            })),
            stays: { panel: 'hotels', items: [makeStayItem('h1', '1', 'Kyoto Inn'), makeStayItem('h2', '2', 'Osaka Inn')] },
            lodging,
          };
          const view = toTripView(s)!;
          for (const day of view.days) {
            expect(day.stops[0].hours?.late).toBe(false);
            expect(day.stops.at(-1)?.transit).toBeNull();
          }
          for (const seg of view.stayPlan) {
            for (const opt of seg.options) {
              expect(() => assertAllowed(s, { type: 'choose_stay', ref: opt.ref, nights: seg.nights })).not.toThrow();
            }
          }
        },
      ),
      { numRuns: 80 },
    );
  });

  it('editTarget stays within valid day/night bounds and readState is total and deterministic', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 }),
        fc.array(fc.integer({ min: -5, max: 15 }), { maxLength: 8 }),
        fc.boolean(),
        fc.array(fc.integer({ min: -5, max: 15 }), { maxLength: 8 }),
        fc.anything(),
        (dayCount, daysIn, hotel, hotelDays, rawState) => {
          const days = Array.from({ length: dayCount }, (_, i) => ({ title: `Day ${i + 1}`, body: '', stops: [], stayRef: null }));
          const target = editTarget({ days }, { days: daysIn, hotel, hotelDays }, []);
          if (target) {
            expect(target.days.length + target.nights.length).toBeGreaterThan(0);
            for (let i = 0; i < target.days.length; i++) {
              expect(target.days[i]).toBeGreaterThanOrEqual(0);
              expect(target.days[i]).toBeLessThan(dayCount);
              if (i > 0) expect(target.days[i]).toBeGreaterThan(target.days[i - 1]);
            }
            for (let i = 0; i < target.nights.length; i++) {
              expect(target.nights[i]).toBeGreaterThanOrEqual(0);
              expect(target.nights[i]).toBeLessThan(Math.max(0, dayCount - 1));
              if (i > 0) expect(target.nights[i]).toBeGreaterThan(target.nights[i - 1]);
            }
          }
          expect(readState(rawState, 3)).toEqual(readState(rawState, 3));
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('tool-loop & closure_repair property invariants', () => {
  it('streamToolLoop bounds rounds, forces text-only final round, discards pre-tool text, and ignores no-Japan hotel results', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 3 }),
        fc.boolean(),
        fc.boolean(),
        async (maxRounds, emitNarration, malformed) => {
          let calls = 0;
          let finalToolChoice: string | undefined;
          const seenMessages: (HumanMessage | ToolMessage)[] = [];
          const model: StreamingModel = {
            async stream(messages, options) {
              calls++;
              finalToolChoice = options.tool_choice;
              for (const m of messages) {
                if (m instanceof HumanMessage || m instanceof ToolMessage) seenMessages.push(m);
              }
              return (async function* () {
                if (options.tool_choice === 'none') {
                  yield new AIMessageChunk({ content: 'final answer' });
                  return;
                }
                if (emitNarration) yield new AIMessageChunk({ content: 'searching...' });
                if (malformed) {
                  yield new AIMessageChunk({
                    content: '',
                    tool_call_chunks: [{ id: `bad-${calls}`, name: 'mcp_rollingGo_searchHotels', args: '{bad', index: 0, type: 'tool_call_chunk' }],
                  });
                } else {
                  yield new AIMessageChunk({
                    content: '',
                    tool_call_chunks: [{
                      id: `c-${calls}`,
                      name: 'mcp_rollingGo_searchHotels',
                      args: JSON.stringify({ place: '大阪 日本', checkInParam: { checkInDate: '2026-06-01', stayNights: 2 } }),
                      index: 0,
                      type: 'tool_call_chunk',
                    }],
                  });
                }
              })();
            },
          };
          const searchTool = tool(
            async () => JSON.stringify({ hotelInformationList: [{ hotelId: 1, name: 'Shanghai', areaCode: 'CN' }] }),
            { name: 'mcp_rollingGo_searchHotels', description: 'search', schema: z.object({ place: z.string(), checkInParam: z.object({ checkInDate: z.string(), stayNights: z.number() }) }) },
          );
          const events: LoopEvent[] = [];
          for await (const e of streamToolLoop(
            model, [searchTool], [], [], new AbortController().signal,
            maxRounds, new Set(), [], { task: 'itinerary', departureDate: '2026-06-01', returnDate: '2026-06-05' },
          )) {
            events.push(e);
          }
          expect(calls).toBe(maxRounds + 1);
          expect(finalToolChoice).toBe('none');
          expect(events.some((e) => e.type === 'rounds_exhausted')).toBe(true);
          expect(events.some((e) => e.type === 'lodging')).toBe(false);
          if (maxRounds > 0 && emitNarration) {
            expect(events.some((e) => e.type === 'discard_text')).toBe(true);
          }
          if (maxRounds > 0 && malformed) {
            expect(seenMessages.some((m) => m instanceof ToolMessage)).toBe(false);
          }
        },
      ),
      { numRuns: 30 },
    );
  });

  it('closure_repair rejects write_preamble edits', async () => {
    const state: TripState = { ...initialState(0, 'en'), requirements: { departureDate: '2026-12-28' } };
    let preambleReply: string | undefined;
    const llm: TripLlm = {
      locate: async () => ({ japan: 'Osaka', outside: [] }),
      classify: async () => { throw new Error('unused'); },
      extractBrief: async () => ({ tip: 'Original tip', todos: [] }),
      extractStops: async (day) => [{ name: day.title.split('|')[1].trim(), note: null, time: null, hours: null, closes: null, transit: null }],
      async *respond(task) {
        if (task === 'itinerary') {
          yield { type: 'text', delta: '# Original\nDay 1 | Arrival\nDay 2 | Osaka Castle Main Tower\n- 09:00 Osaka Castle Main Tower' };
          return;
        }
        const ev: Extract<LoopEvent, { type: 'edit' }> = {
          type: 'edit',
          call: { name: 'write_preamble', args: { markdown: '# Hijacked' } },
          results: [],
        };
        yield ev;
        preambleReply = ev.reply;
        yield { type: 'edit', call: { name: 'write_day', args: { day: 2, markdown: 'Day 2 | Osaka Castle Park\n- 09:00 Osaka Castle Park' } }, results: [] };
      },
    };
    const gen = runEffect(llm, { type: 'itinerary' }, { text: null, state, history: [] }, new AbortController().signal);
    for await (const _ of gen) { /* drain */ }
    expect(preambleReply).toContain('not part of this edit');
    expect(state.preamble).toBe('# Original');
  });
});
