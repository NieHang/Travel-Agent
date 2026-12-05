import {
  assignLodging,
  isSupersededHotelResult,
  lodgingNote,
  recordHotelSearch,
  summarizeStays,
  validateHotelSearch,
} from './lodging.js';

const tokyo = { city: 'Tokyo', checkIn: '2026-12-05', nights: 3, refs: ['h1', 'h2'] };
const osaka = { city: 'Osaka', checkIn: '2026-12-08', nights: 2, refs: ['h3'] };
const plan = [tokyo, osaka];

it('spells out the dates, day endings and corridor travel day in the server note', () => {
  expect(lodgingNote(plan, { departureDate: '2026-12-05', returnDate: '2026-12-10' })).toBe(
    "[Server note, not from the user] Stay plan from hotel searches: Tokyo, check-in 2026-12-05, check-out 2026-12-08; Osaka, check-in 2026-12-08, check-out 2026-12-10. The app writes the stays line above the Overview and every day's hotel. Do not state nights per city or the number of hotel changes anywhere. Where each day ends: Day 1, Day 2, Day 3 end in Tokyo; Day 4, Day 5 end in Osaka. Move from Tokyo to Osaka on Day 4 (you may visit an en-route city along the corridor on that day with luggage forwarded ahead). A same-base day trip returns to that night's city; never make cross-region round trips such as Tokyo ↔ Kyoto.",
  );
});

it('lists unsearched dates explicitly while preserving the cross-region ban', () => {
  const note = lodgingNote([osaka], { departureDate: '2026-12-06', returnDate: '2026-12-10' });
  expect(note).toContain('Unsearched nights: 2026-12-06 (Day 1), 2026-12-07 (Day 2).');
  expect(note).toContain('Unless the traveler stated their own lodging for those nights, call searchHotels and show_results to cover them');
  expect(note).toContain('never make cross-region round trips such as Tokyo ↔ Kyoto.');
  expect(note).not.toContain('only as day trips');
});

it('trims an earlier stay when a later search adjusts the split unilaterally and preserves its refs', () => {
  const first = recordHotelSearch(null, { place: 'Ueno Station Tokyo', checkInParam: { checkInDate: '2026-12-01', stayNights: 3 } })!;
  const withRefs = first.map(s => ({ ...s, refs: ['h1'] }));
  const second = recordHotelSearch(withRefs, { place: 'Osaka', checkInParam: { checkInDate: '2026-12-03', stayNights: 3 } })!;
  expect(second).toEqual([
    { city: 'Tokyo', checkIn: '2026-12-01', nights: 2, refs: ['h1'] },
    { city: 'Osaka', checkIn: '2026-12-03', nights: 3, refs: [] },
  ]);
  expect(isSupersededHotelResult(second, { place: 'Tokyo', checkInParam: { checkInDate: '2026-12-01', stayNights: 3 } })).toBe(false);
});

it('replaces a stay when the base city changes on the same check-in date and marks the old search superseded', () => {
  const kyoto = [{ city: 'Kyoto', checkIn: '2026-12-04', nights: 2, refs: ['h1'] }];
  const updated = recordHotelSearch(kyoto, { place: '难波 大阪', checkInParam: { checkInDate: '2026-12-04', stayNights: 2 } })!;
  expect(updated).toEqual([{ city: '大阪', checkIn: '2026-12-04', nights: 2, refs: [] }]);
  expect(isSupersededHotelResult(updated, { place: 'Kyoto', checkInParam: { checkInDate: '2026-12-04', stayNights: 2 } })).toBe(true);
});

it('preserves grounded refs when a same-city retry shifts check-in, and preserves both ends when a middle night is carved out', () => {
  const initial = [{ city: 'Kyoto', checkIn: '2026-12-02', nights: 2, refs: ['h1'] }];
  const shifted = recordHotelSearch(initial, { place: 'Kyoto Station', checkInParam: { checkInDate: '2026-12-01', stayNights: 3 } })!;
  expect(shifted).toEqual([{ city: 'Kyoto', checkIn: '2026-12-01', nights: 3, refs: ['h1'] }]);

  const fiveNights = [{ city: 'Tokyo', checkIn: '2026-12-01', nights: 5, refs: ['h1'] }];
  const split = recordHotelSearch(fiveNights, { place: 'Hakone', checkInParam: { checkInDate: '2026-12-03', stayNights: 1 } })!;
  expect(split).toEqual([
    { city: 'Tokyo', checkIn: '2026-12-01', nights: 2, refs: ['h1'] },
    { city: 'Hakone', checkIn: '2026-12-03', nights: 1, refs: [] },
    { city: 'Tokyo', checkIn: '2026-12-04', nights: 2, refs: ['h1'] },
  ]);
});

it('validates search dates against trip departure and return dates', () => {
  const dates = { departureDate: '2026-12-01', returnDate: '2026-12-06' };
  expect(validateHotelSearch({ place: 'Tokyo', checkInParam: { checkInDate: '2026-12-01', stayNights: 3 } }, dates)).toBeNull();
  expect(validateHotelSearch({ place: 'Tokyo', checkInParam: { checkInDate: '2026-11-30', stayNights: 2 } }, dates)).toContain('departureDate 2026-12-01');
  expect(validateHotelSearch({ place: 'Osaka', checkInParam: { checkInDate: '2026-12-04', stayNights: 3 } }, dates)).toContain('returnDate 2026-12-06');
  expect(validateHotelSearch({ place: 'Nara', checkInParam: { checkInDate: '2026-12-01', stayNights: 1 } }, { departureDate: '2026-12-01', returnDate: '2026-12-01' })).toContain('same-day trip');
});

it('summarizes partial own-stay nights and counts same-city hotel swaps accurately', () => {
  const summary = summarizeStays([{ city: '大阪', checkIn: '2026-12-03', nights: 3, refs: ['h1'] }], 'zh', {
    departureDate: '2026-12-01',
    returnDate: '2026-12-06',
    days: [
      { title: '第1天 | 东京浅草', stayRef: null },
      { title: '第2天 | 上野公园', stayRef: null },
      { title: '第3天 | 大阪城', stayRef: 'h1' },
      { title: '第4天 | 京都一日游', stayRef: 'h1' },
      { title: '第5天 | 梅田', stayRef: 'h1' },
      { title: '第6天 | 返程', stayRef: null },
    ],
  });
  expect(summary).toEqual({
    segments: [
      { city: '东京', nights: 2, own: true },
      { city: '大阪', nights: 3, own: false },
    ],
    hotelChanges: 0,
  });

  const swapped = summarizeStays([{ city: 'Kyoto', checkIn: '2026-12-01', nights: 3, refs: ['h1', 'h2'] }], 'en', {
    departureDate: '2026-12-01',
    returnDate: '2026-12-04',
    days: [
      { title: 'Day 1 | Kiyomizu', stayRef: 'h1' },
      { title: 'Day 2 | Fushimi', stayRef: 'h1' },
      { title: 'Day 3 | Arashiyama', stayRef: 'h2' },
      { title: 'Day 4 | Departure', stayRef: null },
    ],
  });
  expect(swapped.hotelChanges).toBe(1);

  const localized = summarizeStays([{ city: '大阪', checkIn: '2026-12-03', nights: 3, refs: ['h1'] }], 'en', {
    departureDate: '2026-12-01',
    returnDate: '2026-12-06',
    days: [
      { title: 'Day 1 | Senso-ji · Nakamise (light)', stayRef: null },
      { title: 'Day 2 | Meiji Jingu · Shibuya (standard)', stayRef: null },
      { title: 'Day 3 | Osaka Castle', stayRef: 'h1' },
      { title: 'Day 4 | Kyoto day trip', stayRef: 'h1' },
      { title: 'Day 5 | Umeda', stayRef: 'h1' },
      { title: 'Day 6 | Departure', stayRef: null },
    ],
  });
  expect(localized.segments).toEqual([
    { city: 'Tokyo', nights: 2, own: true },
    { city: 'Osaka', nights: 3, own: false },
  ]);
});

it('uses the most frequently named eligible hotel across each stay', () => {
  expect(assignLodging(plan, '2026-12-05', ['h2', 'h2', 'h3', 'h3', 'h3']))
    .toEqual(['h2', 'h2', 'h2', 'h3', 'h3']);
});

it('keeps what the model wrote on nights no stay covers and falls back to the first ref when no eligible hotel was named', () => {
  expect(assignLodging([tokyo], '2026-12-03', [null, 'h9', 'h3', null, null]))
    .toEqual([null, 'h9', 'h1', 'h1', 'h1']);
});

it('leaves nights without a grounded hotel empty', () => {
  expect(assignLodging([{ ...osaka, refs: [] }], '2026-12-08', ['h3', null])).toEqual([null, null]);
});
