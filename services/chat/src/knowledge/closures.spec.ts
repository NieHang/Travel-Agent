import { expect, it } from 'vitest';
import { ClosedSchema, findClosedPlacesInDay, findClosedStops, isClosedOn } from './closures.js';
import { loadLibrary } from './library.js';
import { readerText } from './page.js';
import { readWikiTool } from './read-tool.js';

const wiki = loadLibrary();
const yearEnd = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];

it('applies exact dates, inclusive ranges, wrapping annual closures and explicit openings', () => {
  const rule = ClosedSchema.parse({
    dates: ['2026-12-01'], ranges: [{ from: '2026-12-03', to: '2026-12-05' }],
    annual: [{ from: '12-28', to: '01-01' }], weekdays: [{ day: 'Wed' }], openDates: ['2027-03-31'],
  });
  const dates = ['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-27', ...yearEnd, '2027-01-02', '2027-03-31'];
  expect(dates.filter(date => isClosedOn(rule, date))).toEqual(['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-05', ...yearEnd]);
});

it.each([
  ['stay', ['2026-11-16', '2026-11-23']],
  ['open', ['2026-11-16']],
  ['next_day', ['2026-11-16', '2026-11-24']],
] as const)('applies Monday holiday policy %s', (onHoliday, expected) => {
  const rule = ClosedSchema.parse({ weekdays: [{ day: 'Mon', onHoliday }] });
  expect(['2026-11-16', '2026-11-17', '2026-11-23', '2026-11-24'].filter(d => isClosedOn(rule, d))).toEqual(expected);
});

it('moves next_weekday closures past consecutive Japanese holidays', () => {
  const rule = ClosedSchema.parse({ weekdays: [{ day: 'Mon', onHoliday: 'next_weekday' }] });
  const dates = ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07'];
  expect(dates.filter(d => isClosedOn(rule, d))).toEqual(['2026-09-24', '2026-05-07']);
});

const holidayPair = ['2026-11-23', '2026-11-24'];
it.each([
  ['osaka/osaka-castle-main-tower', ['2026-12-27', ...yearEnd, '2027-01-02'], yearEnd],
  ['tokyo/tokyo-national-museum', holidayPair, ['2026-11-24']],
  ['kyoto/kyoto-national-museum', holidayPair, ['2026-11-24']],
  ['kyoto/katsura-imperial-villa', holidayPair, ['2026-11-24']],
  ['kyoto/nanzen-ji', yearEnd, yearEnd.slice(0, 4)],
  ['kyoto/nijo-castle', yearEnd, yearEnd.slice(1, 4)],
  ['kyoto/kyoto-railway-museum', ['2026-12-01', '2026-12-02', '2026-12-03', '2027-03-31'], ['2026-12-01', '2026-12-02', '2026-12-03']],
] as const)('uses only full-site closures for %s', (id, dates, expected) => {
  const page = wiki.get(id);
  expect(dates.filter(date => page?.type === 'place' && isClosedOn(page.closed, date))).toEqual(expected);
});

it.each([
  ['osaka/osaka-castle-area', '## Closed during this trip', 'Osaka Castle Main Tower'],
  ['kyoto/central', '## Closed during this trip', 'Nijo Castle'],
  ['kyoto/nijo-castle', 'CLOSED during this trip:', 'Nijo Castle'],
])('surfaces closures on %s only for affected trips', async (id, banner, place) => {
  for (const [date, closed] of [['2026-12-29', true], ['2026-12-27', false]] as const) {
    const rendered = readerText(wiki.get(id)!, wiki, [date]);
    const read = await readWikiTool(wiki, 'en', [date]).invoke({ pages: [id] });
    expect(read.content).toBe(rendered);
    expect(rendered.includes(banner)).toBe(closed);
    if (closed) {
      expect(rendered).toContain(place);
      expect(rendered).toContain('Day 1 (2026-12-29)');
    }
  }
});

it('matches multilingual stops and suffixes once per place and day, keeping the park separate', () => {
  const days = [['Osaka Castle Park'], ['大阪城天守阁（参观）', 'Osaka Castle Tower'], ['大阪城天守閣'], ['Osaka Castle Main Tower (visit)']]
    .map(names => ({ stops: names.map(name => ({ name })) }));
  const hits = findClosedStops(days, '2026-12-28', wiki);
  expect(hits.map(v => [v.dayIndex, v.date, v.stopName, v.pageId])).toEqual([
    [1, '2026-12-29', '大阪城天守阁（参观）', 'osaka/osaka-castle-main-tower'],
    [2, '2026-12-30', '大阪城天守閣', 'osaka/osaka-castle-main-tower'],
    [3, '2026-12-31', 'Osaka Castle Main Tower (visit)', 'osaka/osaka-castle-main-tower'],
  ]);
});

it('checks the header and timed visits while excluding alternatives and lodging', () => {
  const body = ['- 09:00 Nijo Castle by subway: grounds', '- Alternatives: Katsura Imperial Villa', '- 备选：大阪城天守阁', '- Tonight: Kyoto National Museum'].join('\n');
  expect(findClosedPlacesInDay('Day 1 | Nanzen-ji (light)', body, '2026-12-29', wiki).map(hit => hit.placeTitle)).toEqual(['Nanzen-ji', 'Nijo Castle']);
  expect(findClosedPlacesInDay('Day 1 | Osaka Castle Park', '- 10:00 Osaka Castle Park', '2026-12-29', wiki)).toEqual([]);
});
