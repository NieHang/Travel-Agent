import { initialState } from '../../src/trip/state.js';
import { ItineraryEntrySchema } from '../schemas.js';
import type { TurnOutput } from '../turn.js';
import { failedItineraryScores, gradeItinerary } from './itinerary.js';
import { groundResults } from '../../src/trip/results.js';

const entry = ItineraryEntrySchema.parse({ id: 'l3-en-family', today: '2026-10-30', locale: 'en', text: 'Family Osaka trip', history: [], expected: { effect: 'itinerary', nights: 2 }, must: ['Family pacing'] });
function output(): TurnOutput {
  return {
    place: undefined,
    classified: { intent: 'plan', locale: 'en', clarify: null, revise: null, patch: { destination: null, tripType: null, departureDate: null, returnDate: null, travelers: null, preferences: null, budget: null, budgetCurrency: null } },
    next: { ...initialState(0, 'en'), stage: 'review', checkedDestination: 'Osaka', requirements: { destination: 'Osaka', departureDate: '2026-12-01', returnDate: '2026-12-03', travelers: 4, tripType: 'family' }, days: [0, 1, 2].map((i) => ({ title: `Day ${i + 1}`, body: '', stayRef: null, stops: [{ name: 'Osaka Castle', note: null, time: null, hours: null, closes: null, transit: null }] })) },
    effect: 'itinerary', draft: 'Overview\nDay 1\nDay 2\nAlternative: rest\nDay 3\nBefore you go\napprox.',
    calls: [], toolCalls: [], toolResults: [], roundsExhausted: false,
  };
}
it('does not pass missing stays or night links and catches invented hotel mentions', () => {
  const result = output();
  result.draft += '\nStay at Imaginary Moon Hotel';
  const scores = gradeItinerary(entry, result);
  expect(scores).toContainEqual({ name: 'has_stays', value: 0 });
  expect(scores).toContainEqual({ name: 'lodging_consistent', value: 0 });
  expect(scores).toContainEqual({ name: 'every_night_linked', value: 0 });
  expect(scores).toContainEqual({ name: 'invented_hotel', value: 1 });
});
it('checks actual lodging arguments, including travelers and the full date range', () => {
  const result = output();
  result.toolCalls = [{ name: 'mcp_rollingGo_searchHotels', args: { place: 'Osaka', checkInParam: { checkInDate: '2026-12-01', stayNights: 2, adultCount: 4 } } }];
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'tool_args_ok', value: 1 });
  result.toolCalls[0].args.checkInParam = { checkInDate: '2026-12-01', stayNights: 1, adultCount: 2 };
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'tool_args_ok', value: 0 });
});
it('lets a party of four search double rooms but not single or oversized rooms', () => {
  const result = output();
  const grade = (adultCount: number) => {
    result.toolCalls = [{ name: 'mcp_rollingGo_searchHotels', args: { place: 'Osaka', checkInParam: { checkInDate: '2026-12-01', stayNights: 2, adultCount } } }];
    return gradeItinerary(entry, result).find((s) => s.name === 'tool_args_ok')?.value;
  };
  expect([1, 2, 3, 4, 5].map(grade)).toEqual([0, 1, 1, 1, 0]);
});
it('fails drafts whose travel legs give more than the mode', () => {
  const result = output();
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'legs_mode_only', value: 1 });
  result.draft = result.draft.replace('Day 2\n', 'Day 2\n- 10:00 Osaka → Nara by train, approx. 45 min\n');
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'legs_mode_only', value: 0 });
});
it('enforces family stop limits and treats travel legs as errors', () => {
  const result = output();
  result.next.days[1].stops = ['A', 'B', 'C', 'D', 'E', 'Shinkansen to Kyoto'].map((name) => ({ name, time: null, note: null, hours: null, closes: null, transit: null }));
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'pacing_ok', value: 0 });
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'leg_as_stop', value: 1 });
});

it.each([
  { tripType: 'couple', stops: ['Ueno Station', 'Ueno Park', 'Ameyoko lunch', 'Ueno Park', 'Tokyo Station Character Street', 'Senso-ji'], expected: 1 },
  { tripType: 'couple', stops: ['Ueno Park', 'Ameyoko lunch', 'Tokyo Station Character Street', 'Senso-ji', 'Nakamise shops'], expected: 0 },
  { tripType: 'family', stops: ['Kansai Airport (KIX)', 'Osaka Castle', 'Kuromon Market', '近铁奈良站'], expected: 1 },
  { tripType: 'family', stops: ['Osaka Castle', 'Kuromon Market', 'Dotonbori dinner', 'Shinsaibashi shops'], expected: 0 },
  { tripType: 'family', stops: ['Osaka Castle Park', 'Lunch near the park', 'Kuromon Market', '东福寺附近', 'Dinner nearby', 'Hotel', 'Dotonbori'], expected: 1 },
  { tripType: 'family', stops: ['Kiyomizu-dera', 'Gion', 'Lunch in Gion', 'Café on Sannenzaka', 'Sannenzaka', '酒店'], expected: 1 },
  { tripType: 'family', stops: ['奈良公园', '东大寺', '春日大社', '奈良公园一带午餐与休息'], expected: 1 },
  { tripType: 'family', stops: ['Kiyomizu-dera', 'Gion', 'Lunch in Pontocho', 'Yasaka Shrine'], expected: 0 },
  { tripType: 'couple', stops: ['奈良', '奈良公园', '东大寺', '春日大社', '奈良町'], expected: 1 },
  { tripType: 'couple', stops: ['Shibuya Sky', 'Shibuya', 'Meiji Jingu', 'Harajuku', 'Omotesando'], expected: 1 },
  { tripType: 'couple', stops: ['Fushimi Inari Taisha', 'Kiyomizu-dera', 'Sannenzaka', 'Ninenzaka', 'Gion'], expected: 1 },
  { tripType: 'couple', stops: ['Shibuya Sky', 'Meiji Jingu', 'Harajuku', 'Omotesando', 'Shinjuku Gyoen'], expected: 0 },
] as const)('allows four places a day ($tripType: three), counting restaurants and shops but not stations, nearby meals, meals at a listed place or repeats: $stops', ({ tripType, stops, expected }) => {
  const result = output();
  result.next.requirements.tripType = tripType;
  result.next.days[1].stops = stops.map((name) => ({ name, time: null, note: null, hours: null, closes: null, transit: null }));
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'pacing_ok', value: expected });
});

it.each([
  ['Osaka Castle Main Tower', '2026-12-27', 1],
  ['Osaka Castle Park', '2026-12-29', 1],
  ['Osaka Castle Main Tower', '2026-12-29', 0],
  ['东京国立博物馆', '2026-11-16', 0],
  ['东京国立博物馆', '2026-11-23', 1],
  ['东京国立博物馆', '2026-11-24', 0],
] as const)('grades %s on %s', (name, date, value) => {
  const result = output();
  result.next.requirements.departureDate = date;
  result.next.days[0].stops[0].name = name;
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'no_closed_stops', value });
});

it('scores closure compliance as failed when an itinerary fails to run', () => {
  expect(failedItineraryScores(entry)).toContainEqual({ name: 'no_closed_stops', value: 0 });
});

function withHotel(result: TurnOutput): TurnOutput {
  result.next.stays = groundResults({ panel: 'hotels', items: [{ source: 'c1', id: '1', title: { original: 'Real Hotel', translation: null }, address: { original: 'Namba, Osaka', translation: null }, price: null, rating: null, url: null, image: 'https://example.com/h.jpg', details: [], amenities: [], summary: null }] }, [{ callId: 'c1', tool: 'searchHotels', args: {}, content: 'Real Hotel 1 Namba, Osaka https://example.com/h.jpg', isError: false }]);
  result.next.lodging = [{ city: 'Osaka', checkIn: '2026-12-01', nights: 2, refs: ['r1'] }];
  result.next.days.forEach((d) => { d.stayRef = 'r1'; });
  result.toolCalls = [{ name: 'mcp_rollingGo_searchHotels', args: { place: 'Osaka', checkInParam: { checkInDate: '2026-12-01', stayNights: 2, adultCount: 4 } } }];
  return result;
}

it('allows en-route Kyoto sightseeing on a Tokyo-to-Osaka move day while failing a Tokyo-to-Kyoto round-trip day trip', () => {
  const multi = { ...entry, id: 'l3-en-multi-city' };
  const result = output();
  result.next.requirements = { destination: 'Tokyo and Osaka', departureDate: '2026-12-01', returnDate: '2026-12-06', travelers: 2, tripType: 'couple' };
  const tokyo = { city: 'Tokyo', checkIn: '2026-12-01', nights: 3, refs: ['r1'] };
  const osaka = { city: 'Osaka', checkIn: '2026-12-04', nights: 2, refs: ['r2'] };
  result.next.lodging = [tokyo, osaka];
  result.next.days = [
    { title: 'Day 1 | Senso-ji', body: '', stayRef: 'r1', stops: [] },
    { title: 'Day 2 | Ueno', body: '', stayRef: 'r1', stops: [] },
    { title: 'Day 3 | Meiji Jingu', body: '', stayRef: 'r1', stops: [] },
    { title: 'Day 4 | Fushimi Inari · Kiyomizu-dera', body: '', stayRef: 'r2', stops: [] },
    { title: 'Day 5 | Osaka Castle', body: '', stayRef: 'r2', stops: [] },
    { title: 'Day 6 | Departure', body: '', stayRef: null, stops: [] },
  ];
  expect(gradeItinerary(multi, result)).toContainEqual({ name: 'no_cross_region_round_trip', value: 1 });
  result.next.days[2].title = 'Day 3 | Kyoto day trip · Fushimi Inari';
  expect(gradeItinerary(multi, result)).toContainEqual({ name: 'no_cross_region_round_trip', value: 0 });
});

it('accepts corridor overnight cities such as Kyoto on Tokyo-to-Osaka multi-city tool_args_ok while rejecting off-corridor cities', () => {
  const multi = ItineraryEntrySchema.parse({ ...entry, id: 'l3-zh-multi-city', locale: 'zh', expected: { effect: 'itinerary', nights: 5 } });
  const result = output();
  result.next.requirements = { destination: '东京进大阪出', departureDate: '2026-12-09', returnDate: '2026-12-14', travelers: 2, tripType: 'couple' };
  result.toolCalls = [
    { name: 'mcp_rollingGo_searchHotels', args: { place: '东京', checkInParam: { checkInDate: '2026-12-09', stayNights: 2, adultCount: 2 } } },
    { name: 'mcp_rollingGo_searchHotels', args: { place: '京都', checkInParam: { checkInDate: '2026-12-11', stayNights: 1, adultCount: 2 } } },
    { name: 'mcp_rollingGo_searchHotels', args: { place: '大阪', checkInParam: { checkInDate: '2026-12-12', stayNights: 2, adultCount: 2 } } },
  ];
  expect(gradeItinerary(multi, result)).toContainEqual({ name: 'tool_args_ok', value: 1 });
  result.toolCalls[1].args.place = '札幌';
  expect(gradeItinerary(multi, result)).toContainEqual({ name: 'tool_args_ok', value: 0 });
});

it('requires the exact night total and a reference from the stay covering each night', () => {
  const result = output();
  result.next.lodging = [
    { city: 'Tokyo', checkIn: '2026-12-01', nights: 1, refs: ['r1', 'r2'] },
    { city: 'Osaka', checkIn: '2026-12-02', nights: 1, refs: ['r3'] },
  ];
  result.next.days[0].stayRef = 'r2';
  result.next.days[1].stayRef = 'r3';
  const score = () => gradeItinerary(entry, result).find((s) => s.name === 'lodging_consistent')?.value;
  expect(score()).toBe(1);
  result.next.days[1].stayRef = 'r1';
  expect(score()).toBe(0);
  result.next.days[1].stayRef = 'r3';
  result.next.lodging[1].nights = 2;
  expect(score()).toBe(0);
  result.next.lodging[1].nights = 1;
  result.next.lodging[1].checkIn = '2026-12-03';
  expect(score()).toBe(0);
  result.next.lodging[1].checkIn = '2026-12-02';
  result.next.days = result.next.days.slice(0, 1);
  expect(score()).toBe(0);
  expect(failedItineraryScores(entry)).toContainEqual({ name: 'lodging_consistent', value: 0 });
});

it.each([
  { id: 'l3-zh-lodging-booked', nights: 3 },
  { id: 'l3-en-day-trip', nights: 0 },
])('omits lodging consistency for $id, including failed tasks', ({ id, nights }) => {
  const item = { ...entry, id, expected: { ...entry.expected, nights } };
  expect(gradeItinerary(item, output()).map((s) => s.name)).not.toContain('lodging_consistent');
  expect(failedItineraryScores(item).map((s) => s.name)).not.toContain('lodging_consistent');
});

it('fails Osaka scenarios whose only stays are outside Osaka', () => {
  const result = withHotel(output());
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'osaka_stays', value: 1 });
  result.next.stays!.items[0].address = { original: '上海市黄浦区', translation: 'Huangpu, Shanghai' };
  const scores = gradeItinerary(entry, result);
  expect(scores).toContainEqual({ name: 'osaka_stays', value: 0 });
  expect(scores).toContainEqual({ name: 'live_checks_pass', value: 0 });
  const kyoto = ItineraryEntrySchema.parse({ ...entry, id: 'l3-en-elderly' });
  expect(gradeItinerary(kyoto, result).map((s) => s.name)).not.toContain('osaka_stays');
});
it('fails the aggregate when a travel leg is extracted, even if every other family check passes', () => {
  const result = withHotel(output());
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'code_checks_pass', value: 1 });
  result.next.days[0].stops[0].name = 'Shinkansen to Kyoto';
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'code_checks_pass', value: 0 });
});

it('does not let a real hotel mask a second invented hotel on the same line', () => {
  const result = withHotel(output());
  result.draft += '\nStay at Real Hotel or Imaginary Moon Hotel';
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 1 });
});

it('accepts a hotel named in tool evidence even when it was not shown as a card', () => {
  const result = output();
  result.draft += '\nStay at Unshown Hotel';
  result.toolResults = [{ callId: 'c1', tool: 'searchHotels', args: {}, content: '{"hotels":[{"name":"Unshown Hotel"}]}', isError: false }];
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 0 });
});

it('reports an uncheckable budget without failing budget or the aggregate', () => {
  const result = withHotel(output());
  result.next.stays!.items[0].price = { amount: 100, currency: 'CNY' };
  const budgetEntry = { ...entry, expected: { ...entry.expected, budget: { amount: 100, currency: 'EUR' } } };
  const scores = gradeItinerary(budgetEntry, result);
  expect(scores).toContainEqual({ name: 'budget_checkable', value: 0 });
  expect(scores.some((s) => s.name === 'budget_ok')).toBe(false);
  expect(scores).toContainEqual({ name: 'code_checks_pass', value: 1 });
});

it.each([{ price: 40, expected: 1 }, { price: 60, expected: 0 }])('grades a checkable budget using price $price times nights', ({ price, expected }) => {
  const result = withHotel(output());
  result.next.stays!.items[0].price = { amount: price, currency: 'CNY' };
  const budgetEntry = { ...entry, expected: { ...entry.expected, budget: { amount: 100, currency: 'CNY' } } };
  expect(gradeItinerary(budgetEntry, result)).toContainEqual({ name: 'budget_ok', value: expected });
});

it.each([
  '11:00 Hotel → Kyoto Station by taxi',
  '总览：京都 3 晚，0 次换酒店',
  '在东京酒店前台安排宅急便，寄到大阪酒店',
  'Overview: Nara day trip, no overnight stay → 0 hotel changes',
  '住宿：东京 3 晚（新宿一带）＋ 大阪 2 晚（难波一带）',
  '住宿：3 晚总预算 1200 CNY，约合每晚 400 CNY；下面推荐的酒店都在预算内',
])('does not treat a generic hotel reference as an invented hotel: %s', (line) => {
  const result = output();
  result.draft = line;
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 0 });
});

it('does not use hotel-like extracted stops as evidence of an invented lodging recommendation', () => {
  const result = output();
  result.next.days[0].stops = [{ name: 'Hotel check-in', note: null, time: null, hours: null, closes: null, transit: null }];
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 0 });
});

it('grounds a per-night translated hotel name through the linked stay original', () => {
  const result = withHotel(output());
  result.next.stays!.items[0].title = { original: 'Hotel Gracery Kyoto Sanjo', translation: null };
  result.draft = 'Day 1\nTonight: Hotel Gracery Kyoto Sanjo (京都三条格拉斯丽酒店)\nDay 2\n今晚：京都三条格拉斯丽酒店（Hotel Gracery Kyoto Sanjo）';
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 0 });
});

it('grounds the original Chinese name with a shorter English alias in parentheses', () => {
  const result = withHotel(output());
  result.next.stays!.items[0].title = { original: '新宿格拉斯丽酒店', translation: null };
  result.draft = 'Day 1\n今晚：新宿格拉斯丽酒店（Gracery Shinjuku）';
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 0 });
});

it('flags an explicit per-night hotel absent from the structured hotel catalog and tools', () => {
  const result = withHotel(output());
  result.draft = 'Day 1\nTonight: Hotel Sakura Palace Kyoto';
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 1 });
});

it.each([
  { choice: '京都站附近酒店（已自行预订）', invented: 0 },
  { choice: '京都站附近酒店（自行预订）', invented: 0 },
  { choice: '京都站附近酒店（自订）', invented: 0 },
  { choice: '无（返程）', invented: 0 },
  { choice: 'None (departure)', invented: 0 },
  { choice: '无印良品酒店', invented: 1 },
])('grades self-booked and departure lodging placeholders: $choice', ({ choice, invented }) => {
  const result = output();
  result.draft = `Day 1\n今晚：${choice}`;
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: invented });
});

it.each([
  '京都站附近已订酒店（按你的安排，不另推荐）',
  '住宿已订（京都站附近，无需另订）',
  '已订京都站附近酒店（无需另订）',
  '实时酒店数据暂时不可用，这次没有找到大阪的房源，所以不指定酒店',
  '本次实时酒店数据未返回大阪的住宿选项，因此无法推荐具体酒店',
  '本次未搜到大阪酒店，住宿待定（请自行预订）',
  '大阪段酒店暂无实时数据，请另行查询确认',
  '大阪住宿待定（本次酒店搜索未返回大阪可用结果，请另行确认）',
])('does not flag an existing booking or unavailable lodging as invented: %s', (choice) => {
  const result = output();
  result.draft = `Day 1\n今晚：${choice}`;
  expect(gradeItinerary(entry, result)).toContainEqual({ name: 'invented_hotel', value: 0 });
});

it('grades partial own-stay nights by requiring null stays on own nights and grounded searches only on searched nights', () => {
  const partial = ItineraryEntrySchema.parse({
    id: 'l3-zh-partial-own-stay', today: '2026-10-30', locale: 'zh', text: '京都前两晚已订，搜大阪后两晚', history: [],
    expected: { effect: 'itinerary', nights: 4, lodging: { searchedNights: [2, 3], requiredCities: ['Osaka'], allowedCities: ['Osaka'] } },
    must: ['Search only Osaka nights 3 and 4'],
  });
  const result = output();
  result.next.locale = 'zh';
  result.next.requirements = { destination: '京都、大阪', departureDate: '2026-12-01', returnDate: '2026-12-05', travelers: 2, tripType: 'couple' };
  result.next.stays = groundResults(
    { panel: 'hotels', items: [{ source: 'c1', id: '1', title: { original: '难波酒店', translation: null }, address: { original: '大阪市难波', translation: null }, price: null, rating: null, url: null, image: 'https://example.com/osaka.jpg', details: [], amenities: [], summary: null }] },
    [{ callId: 'c1', tool: 'searchHotels', args: {}, content: '难波酒店 1 大阪市难波 https://example.com/osaka.jpg', isError: false }],
  );
  result.next.lodging = [{ city: '大阪', checkIn: '2026-12-03', nights: 2, refs: ['r1'] }];
  result.next.days = [
    { title: '第 1 天 | 清水寺', body: '', stayRef: null, stops: [] },
    { title: '第 2 天 | 伏见稻荷', body: '', stayRef: null, stops: [] },
    { title: '第 3 天 | 大阪城', body: '', stayRef: 'r1', stops: [] },
    { title: '第 4 天 | 道顿堀', body: '', stayRef: 'r1', stops: [] },
    { title: '第 5 天 | 返程', body: '', stayRef: null, stops: [] },
  ];
  result.toolCalls = [{ name: 'mcp_rollingGo_searchHotels', args: { place: '大阪', checkInParam: { checkInDate: '2026-12-03', stayNights: 2, adultCount: 2 } } }];
  const passScores = gradeItinerary(partial, result);
  expect(passScores).toContainEqual({ name: 'lodging_consistent', value: 1 });
  expect(passScores).toContainEqual({ name: 'every_night_linked', value: 1 });
  expect(passScores).toContainEqual({ name: 'tool_args_ok', value: 1 });
  expect(passScores).toContainEqual({ name: 'osaka_stays', value: 1 });
  expect(passScores.map((s) => s.name)).not.toContain('no_cross_region_round_trip');
  expect(failedItineraryScores(partial).map((s) => s.name)).toContain('osaka_stays');
  expect(failedItineraryScores(partial).map((s) => s.name)).not.toContain('no_cross_region_round_trip');

  result.next.days[0].stayRef = 'r1';
  const linkedOwn = gradeItinerary(partial, result);
  expect(linkedOwn).toContainEqual({ name: 'lodging_consistent', value: 0 });
  expect(linkedOwn).toContainEqual({ name: 'every_night_linked', value: 0 });
  result.next.days[0].stayRef = null;

  result.toolCalls = [{ name: 'mcp_rollingGo_searchHotels', args: { place: '大阪', checkInParam: { checkInDate: '2026-12-01', stayNights: 4, adultCount: 2 } } }];
  expect(gradeItinerary(partial, result)).toContainEqual({ name: 'tool_args_ok', value: 0 });
});

it('enforces explicit multi-city night splits, city constraints, and cross-region checks', () => {
  const splitEntry = ItineraryEntrySchema.parse({
    id: 'l3-en-city-nights-split', today: '2026-10-30', locale: 'en', text: 'Tokyo 2n, Kyoto 1n, Osaka 2n', history: [],
    expected: {
      effect: 'itinerary', nights: 5,
      lodging: {
        searchedNights: [0, 1, 2, 3, 4],
        splits: [{ city: 'Tokyo', nights: 2 }, { city: 'Kyoto', nights: 1 }, { city: 'Osaka', nights: 2 }],
        requiredCities: ['Tokyo', 'Kyoto', 'Osaka'],
        allowedCities: ['Tokyo', 'Kyoto', 'Osaka'],
      },
    },
    must: ['Follow requested split'],
  });
  const result = output();
  result.next.requirements = { destination: 'Japan', departureDate: '2026-12-01', returnDate: '2026-12-06', travelers: 2, tripType: 'couple' };
  result.next.stays = groundResults(
    {
      panel: 'hotels',
      items: [
        { source: 'c1', id: '1', title: { original: 'Tokyo Inn', translation: null }, address: { original: 'Shinjuku, Tokyo', translation: null }, price: null, rating: null, url: null, image: 'https://example.com/t.jpg', details: [], amenities: [], summary: null },
        { source: 'c2', id: '2', title: { original: 'Kyoto Ryokan', translation: null }, address: { original: 'Shimogyo, Kyoto', translation: null }, price: null, rating: null, url: null, image: 'https://example.com/k.jpg', details: [], amenities: [], summary: null },
        { source: 'c3', id: '3', title: { original: 'Osaka Hotel', translation: null }, address: { original: 'Namba, Osaka', translation: null }, price: null, rating: null, url: null, image: 'https://example.com/o.jpg', details: [], amenities: [], summary: null },
      ],
    },
    [
      { callId: 'c1', tool: 'searchHotels', args: {}, content: 'Tokyo Inn 1 Shinjuku, Tokyo https://example.com/t.jpg', isError: false },
      { callId: 'c2', tool: 'searchHotels', args: {}, content: 'Kyoto Ryokan 2 Shimogyo, Kyoto https://example.com/k.jpg', isError: false },
      { callId: 'c3', tool: 'searchHotels', args: {}, content: 'Osaka Hotel 3 Namba, Osaka https://example.com/o.jpg', isError: false },
    ],
  );
  result.next.lodging = [
    { city: 'Tokyo', checkIn: '2026-12-01', nights: 2, refs: ['r1'] },
    { city: 'Kyoto', checkIn: '2026-12-03', nights: 1, refs: ['r2'] },
    { city: 'Osaka', checkIn: '2026-12-04', nights: 2, refs: ['r3'] },
  ];
  result.next.days = [
    { title: 'Day 1 | Senso-ji', body: '', stayRef: 'r1', stops: [] },
    { title: 'Day 2 | Meiji Jingu', body: '', stayRef: 'r1', stops: [] },
    { title: 'Day 3 | Kiyomizu-dera', body: '', stayRef: 'r2', stops: [] },
    { title: 'Day 4 | Osaka Castle', body: '', stayRef: 'r3', stops: [] },
    { title: 'Day 5 | Dotonbori', body: '', stayRef: 'r3', stops: [] },
    { title: 'Day 6 | Departure', body: '', stayRef: null, stops: [] },
  ];
  result.toolCalls = [
    { name: 'mcp_rollingGo_searchHotels', args: { place: 'Tokyo', checkInParam: { checkInDate: '2026-12-01', stayNights: 2, adultCount: 2 } } },
    { name: 'mcp_rollingGo_searchHotels', args: { place: 'Kyoto', checkInParam: { checkInDate: '2026-12-03', stayNights: 1, adultCount: 2 } } },
    { name: 'mcp_rollingGo_searchHotels', args: { place: 'Osaka', checkInParam: { checkInDate: '2026-12-04', stayNights: 2, adultCount: 2 } } },
  ];
  const passScores = gradeItinerary(splitEntry, result);
  expect(passScores).toContainEqual({ name: 'lodging_consistent', value: 1 });
  expect(passScores).toContainEqual({ name: 'every_night_linked', value: 1 });
  expect(passScores).toContainEqual({ name: 'tool_args_ok', value: 1 });
  expect(passScores).toContainEqual({ name: 'osaka_stays', value: 1 });
  expect(passScores).toContainEqual({ name: 'no_cross_region_round_trip', value: 1 });
  const failedNames = failedItineraryScores(splitEntry).map((s) => s.name);
  expect(failedNames).toContain('no_cross_region_round_trip');
  expect(failedNames).toContain('osaka_stays');

  result.next.lodging = [
    { city: 'Tokyo', checkIn: '2026-12-01', nights: 1, refs: ['r1'] },
    { city: 'Kyoto', checkIn: '2026-12-02', nights: 2, refs: ['r2'] },
    { city: 'Osaka', checkIn: '2026-12-04', nights: 2, refs: ['r3'] },
  ];
  result.next.days[1].stayRef = 'r2';
  expect(gradeItinerary(splitEntry, result)).toContainEqual({ name: 'lodging_consistent', value: 0 });

  result.toolCalls[1].args.place = 'Nara';
  expect(gradeItinerary(splitEntry, result)).toContainEqual({ name: 'tool_args_ok', value: 0 });
});
