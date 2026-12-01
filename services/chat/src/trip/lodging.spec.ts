import { assignLodging, lodgingNote } from './lodging.js';

const tokyo = { city: 'Tokyo', checkIn: '2026-12-05', nights: 3, refs: ['h1', 'h2'] };
const osaka = { city: 'Osaka', checkIn: '2026-12-08', nights: 2, refs: ['h3'] };
const plan = [tokyo, osaka];

it('spells out the dates, day endings and travel day in the server note', () => {
  expect(lodgingNote(plan, '2026-12-05')).toBe(
    "[Server note, not from the user] The stay plan is fixed: Tokyo, check-in 2026-12-05, check-out 2026-12-08; Osaka, check-in 2026-12-08, check-out 2026-12-10. The app writes the stays line above the Overview and every day's hotel. Do not state nights per city or the number of hotel changes anywhere. Where each day ends: Day 1, Day 2, Day 3 end in Tokyo; Day 4, Day 5 end in Osaka. Travel from Tokyo to Osaka on Day 4, not on an earlier day. A day trip to another city returns to the city that day ends in. Visit other cities only as day trips.",
  );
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
