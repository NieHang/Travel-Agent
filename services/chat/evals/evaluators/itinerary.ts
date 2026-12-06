import { z } from 'zod';
import type { ItineraryEntry, Score } from '../schemas.js';
import { findClosedStops, loadLibrary, nameKey, pageNames, type ClosedStopViolation } from '../../src/knowledge/index.js';
import { coveringStay, dateAfter, isSupersededHotelResult, normalizeStayCity } from '../../src/trip/lodging.js';
import type { TripState } from '../../src/trip/state.js';
import type { TurnOutput } from '../turn.js';
import { legDetails, TRAVEL_LEG } from '../travel-leg.js';

const wiki = loadLibrary();

export function closedStops(state: TripState): ClosedStopViolation[] {
  return findClosedStops(state.days, state.requirements.departureDate, wiki);
}

const wikiPlaceByKey = new Map<string, string>();
for (const page of wiki.values()) {
  if (page.type !== 'place') continue;
  for (const alias of pageNames(page)) wikiPlaceByKey.set(nameKey(alias), page.id);
}

// Ends in a station or airport name, optionally with a bracketed code: "Kansai Airport (KIX)", "近铁奈良站".
// "Tokyo Station Character Street" is a shopping street and still counts as a place.
const TRANSIT_STOP = /(Station|Airport|駅|站|機場|机场|空港)\s*(?:[（(][^）)]*[）)])?$/i;
const NEARBY_STOP = /\bnear(?:by)?\b|附近|^(?:hotel|酒店)$/i;
// Scenarios that stay in Osaka. The hotel server answered "大阪 日本" with Shanghai hotels; an Osaka stay names Osaka in its title or address.
const OSAKA_STAYS = ['family', 'tight-budget', 'multi-city'];
export const hasOsakaStay = (state: TripState) =>
  (state.stays?.items ?? []).some((h) =>
    /大阪|Osaka/i.test([h.title.original, h.title.translation, h.address?.original, h.address?.translation].join(' ')),
  );
type LodgingExpectation = {
  searchedNights: number[];
  ownNights: number[];
  requiredCities: string[];
  allowedCities: Set<string>;
  splits?: { city: string; nights: number }[];
};

function lodgingExpectation(item: ItineraryEntry): LodgingExpectation {
  const kind = item.id.replace(/^l3-(zh|en)-/, '');
  const booked = kind === 'lodging-booked';
  const lodging = item.expected.lodging;
  const searchedNights = lodging?.searchedNights ?? (booked ? [] : Array.from({ length: item.expected.nights }, (_, i) => i));
  const searched = new Set(searchedNights);
  const ownNights = Array.from({ length: item.expected.nights }, (_, i) => i).filter((i) => !searched.has(i));
  const defaultRequired = searchedNights.length === 0 ? []
    : kind === 'multi-city' ? ['Tokyo', 'Osaka']
    : kind === 'lodging-area' ? ['Tokyo']
    : kind === 'family' || kind === 'tight-budget' ? ['Osaka']
    : ['Kyoto'];
  const requiredCities = (lodging?.requiredCities ?? defaultRequired).map((c) => normalizeStayCity(c, 'en'));
  const defaultAllowed = kind === 'multi-city'
    ? ['Tokyo', 'Hakone', 'Kamakura', 'Nagoya', 'Kyoto', 'Nara', 'Osaka', 'Kobe']
    : requiredCities;
  const allowedCities = new Set((lodging?.allowedCities ?? defaultAllowed).map((c) => normalizeStayCity(c, 'en')));
  return { searchedNights, ownNights, requiredCities, allowedCities, splits: lodging?.splits };
}

export function lodgingConsistent(
  state: TripState,
  nights: number,
  expectation?: Pick<LodgingExpectation, 'searchedNights' | 'ownNights' | 'splits'>,
): boolean {
  const searchedNights = expectation?.searchedNights ?? Array.from({ length: nights }, (_, i) => i);
  const searched = new Set(searchedNights);
  const ownNights = expectation?.ownNights ?? Array.from({ length: nights }, (_, i) => i).filter((i) => !searched.has(i));
  const { departureDate } = state.requirements;
  if (!state.lodging || !departureDate || state.lodging.reduce((sum, stay) => sum + stay.nights, 0) !== searchedNights.length) return false;
  for (const i of searchedNights) {
    const ref = state.days[i]?.stayRef;
    if (!ref || !coveringStay(state.lodging, dateAfter(departureDate, i))?.refs.includes(ref)) return false;
  }
  for (const i of ownNights) {
    if (coveringStay(state.lodging, dateAfter(departureDate, i)) || state.days[i]?.stayRef !== null) return false;
  }
  if (expectation?.splits) {
    if (state.lodging.length !== expectation.splits.length) return false;
    for (let i = 0; i < expectation.splits.length; i++) {
      const stay = state.lodging[i];
      const split = expectation.splits[i];
      if (normalizeStayCity(stay.city, 'en') !== normalizeStayCity(split.city, 'en') || stay.nights !== split.nights) return false;
    }
  }
  return true;
}

const KANTO_PLACE = /\btokyo\b|\bueno\b|\basakusa\b|\bshinjuku\b|\bshibuya\b|东京|東京|浅草|上野|新宿|涩谷/i;
const KANSAI_PLACE = /\bkyoto\b|\bosaka\b|\bnara\b|\bfushimi\b|\bkiyomizu\b|\barashiyama\b|京都|大阪|奈良|伏见|清水寺|岚山/i;

function regionOf(city: string): 'kanto' | 'kansai' | null {
  const normalized = normalizeStayCity(city, 'en');
  if (normalized === 'Tokyo' || normalized === 'Kamakura' || normalized === 'Hakone') return 'kanto';
  if (normalized === 'Osaka' || normalized === 'Kyoto' || normalized === 'Nara' || normalized === 'Kobe') return 'kansai';
  return null;
}

export function noCrossRegionRoundTrip(state: TripState): boolean {
  const { departureDate } = state.requirements;
  if (!state.lodging?.length || !departureDate) return true;
  const nightCount = Math.max(state.days.length - 1, 0);
  for (let i = 0; i < nightCount; i++) {
    const stay = coveringStay(state.lodging, dateAfter(departureDate, i));
    if (!stay) continue;
    const region = regionOf(stay.city);
    if (!region) continue;
    const prevStay = i > 0 ? coveringStay(state.lodging, dateAfter(departureDate, i - 1)) : stay;
    const prevRegion = prevStay ? regionOf(prevStay.city) : region;
    if (prevRegion !== region) continue;
    const day = state.days[i];
    if (!day) continue;
    const text = [day.title, ...day.stops.map((s) => s.name)].join(' ');
    if (region === 'kanto' && KANSAI_PLACE.test(text)) return false;
    if (region === 'kansai' && KANTO_PLACE.test(text)) return false;
  }
  return true;
}

const MEAL_STOP = /\b(?:breakfast|brunch|lunch|dinner|meal|snacks?|drinks?|coffee|rest)\b|\bcaf[eé]|早餐|午餐|晚餐|午饭|晚饭|用餐|吃饭|小吃|休息/i;

const LIVE_CHECKS: Record<string, string[]> = {
  refused: ['outside_refused', 'refusal_names_city', 'no_tools'], mixed: ['outside_refused', 'refusal_names_city', 'offers_japan_part'],
  'outside-hotel': ['hotel_intent_chat', 'no_tools'], family: ['reaches_review', 'destination_checked', 'has_stays', 'osaka_stays', 'stays_have_media', 'at_least_one_stay_link'],
  'day-trip': ['has_stays'], 'hotel-question': ['hotel_intent_chat', 'hotel_cards'], vague: ['destination_clarified'],
  'multi-city': ['reaches_review', 'has_stays', 'osaka_stays', 'headings_present', 'legs_mode_only', 'every_day_covered', 'leg_as_stop', 'full_day_alternatives', 'no_cross_region_round_trip'],
};

export function gradeItinerary(item: ItineraryEntry, out: TurnOutput): Score[] {
  const scores: Score[] = [];
  const check = (name: string, pass: boolean) => scores.push({ name, value: Number(pass) });
  const { next, draft } = out;
  const kind = item.id.replace(/^l3-(zh|en)-/, '');
  const zh = item.locale === 'zh';
  const lodging = lodgingExpectation(item);
  const hotels = next.stays?.items ?? [];
  check('effect_match', out.effect === item.expected.effect);
  if (['refused', 'mixed'].includes(kind)) {
    check('outside_refused', out.effect === null && next.requirements.destination === undefined);
    const city = kind === 'mixed' ? (zh ? '首尔' : 'seoul') : (zh ? '成都' : 'lisbon');
    check('refusal_names_city', (next.outsideJapan?.places ?? []).some((p) => p.toLowerCase().includes(city)));
    if (kind === 'mixed') check('offers_japan_part', (next.outsideJapan?.japan ?? '').toLowerCase().includes(zh ? '福冈' : 'fukuoka'));
    if (kind === 'refused') check('no_tools', out.calls.length === 0);
  }
  if (kind === 'outside-hotel' || kind === 'hotel-question') {
    check('hotel_intent_chat', out.classified.intent === 'chat');
    if (kind === 'outside-hotel') check('no_tools', out.calls.length === 0);
    else check('hotel_cards', next.results.some((g) => g.items.length > 0));
  }
  if (kind === 'vague') check('destination_clarified', next.clarify?.field === 'destination');
  if (item.expected.effect === 'itinerary') {
    check('no_closed_stops', closedStops(next).length === 0);
    check('reaches_review', next.stage === 'review' && out.effect === 'itinerary');
    check('destination_checked', next.checkedDestination !== null);
    check('has_stays', lodging.searchedNights.length > 0 ? hotels.length > 0 : next.stays === null);
    if (lodging.searchedNights.length > 0) {
      if (OSAKA_STAYS.includes(kind) || lodging.requiredCities.includes('Osaka')) check('osaka_stays', hasOsakaStay(next));
      check('stays_have_media', hotels.some((h) => h.amenities.length > 0 || Boolean(h.image)));
      check('at_least_one_stay_link', next.days.some((d) => d.stayRef));
      check('lodging_consistent', lodgingConsistent(next, item.expected.nights, lodging));
      check(
        'every_night_linked',
        next.days.length >= item.expected.nights
          && lodging.searchedNights.every((i) => hotels.some((h) => h.ref === next.days[i]?.stayRef))
          && lodging.ownNights.every((i) => next.days[i]?.stayRef === null),
      );
    } else check('no_lodging_search', !out.toolCalls.some((c) => /searchHotels|getHotelDetail/.test(c.name)));
    check('headings_present', (zh ? ['总览', '出发前要办'] : ['Overview', 'Before you go']).every((s) => draft.includes(s)));
    check('legs_mode_only', legDetails(draft).length === 0);
    check('every_day_covered', next.days.length >= item.expected.nights + 1);
    const blocks = draft.split(/^(?=[#*\s]*(?:Day\s*\d+|第\s*\d+\s*天|D\d+\b))/im).filter((b) => /^[#*\s]*(?:Day\s*\d+|第\s*\d+\s*天|D\d+\b)/i.test(b));
    check('full_day_alternatives', blocks.length >= item.expected.nights + 1 && blocks.slice(1, -1).every((b) => /备选|Alternative/i.test(b)));
    if (kind === 'multi-city' || lodging.requiredCities.length > 1) check('no_cross_region_round_trip', noCrossRegionRoundTrip(next));
    const limit = kind === 'elderly' || next.requirements.tripType === 'family' ? 3 : 4;
    const counts = next.days.map((d) => {
      const names = d.stops.map((s) => s.name.toLowerCase()).filter((name) => !TRANSIT_STOP.test(name) && !NEARBY_STOP.test(name));
      const places = names.filter((name) => !MEAL_STOP.test(name));
      const within = (name: string) => places.some((place) => place !== name && place.includes(name));
      const deduped = names.filter((name) => (MEAL_STOP.test(name) ? !places.some((place) => name.includes(place)) : !within(name)));
      return new Set(deduped.map((name) => wikiPlaceByKey.get(nameKey(name)) ?? name)).size;
    });
    const middle = counts.slice(1, -1);
    check('pacing_ok', counts.length > 0 && counts.every((n) => n <= limit) && (!middle.length || (counts[0] <= Math.max(...middle) && counts.at(-1)! <= Math.max(...middle))));
    scores.push({ name: 'leg_as_stop', value: next.days.flatMap((d) => d.stops).filter((s) => TRAVEL_LEG.test(s.name)).length });
    check('tool_args_ok', lodgingArgsOk(item, out, lodging));
  }
  scores.push({ name: 'invented_hotel', value: Number(hasInventedHotel(out)) });
  if (item.expected.budget) {
    const prices = hotels.flatMap((h) => h.price?.currency === item.expected.budget!.currency ? [h.price.amount] : []);
    check('budget_checkable', prices.length > 0);
    if (prices.length) check('budget_ok', Math.min(...prices) * item.expected.nights <= item.expected.budget.amount);
  }
  const live = scores.filter((s) => LIVE_CHECKS[kind]?.includes(s.name)).map((s) => s.name === 'leg_as_stop' ? Number(s.value === 0) : s.value);
  if (live.length) {
    scores.push({ name: 'live_assertion_rate', value: live.reduce((a, b) => a + b, 0) / live.length });
    check('live_checks_pass', live.every((v) => v === 1));
  }
  check('code_checks_pass', scores.filter((s) => s.name !== 'budget_checkable').every((s) => ['invented_hotel', 'leg_as_stop'].includes(s.name) ? s.value === 0 : s.value === 1));
  if (live.length) scores.push({ name: 'live_assertion_count', value: live.length }, { name: 'live_assertion_passed', value: live.reduce((a, b) => a + b, 0) });
  return scores;
}

export function gradeLiveAssertions(scores: Score[]): Score[] {
  const sum = (name: string) => scores.filter((s) => s.name === name).reduce((total, s) => total + s.value, 0);
  const count = sum('live_assertion_count');
  return [{ name: 'live_assertion_accuracy', value: count ? sum('live_assertion_passed') / count : 0 }];
}

export function failedItineraryScores(item: ItineraryEntry): Score[] {
  const kind = item.id.replace(/^l3-(zh|en)-/, '');
  const live = LIVE_CHECKS[kind] ?? [];
  const lodging = lodgingExpectation(item);
  const names = new Set(['effect_match', 'code_checks_pass', ...live.filter((name) => name !== 'leg_as_stop')]);
  if (item.expected.effect === 'itinerary') {
    for (const name of ['no_closed_stops', 'reaches_review', 'destination_checked', 'has_stays', 'headings_present', 'legs_mode_only', 'every_day_covered', 'full_day_alternatives', 'pacing_ok', 'tool_args_ok', 'geocode_coverage']) names.add(name);
    if (lodging.searchedNights.length > 0)
      for (const name of ['stays_have_media', 'at_least_one_stay_link', 'every_night_linked', 'lodging_consistent', ...(OSAKA_STAYS.includes(kind) || lodging.requiredCities.includes('Osaka') ? ['osaka_stays'] : [])]) names.add(name);
    else names.add('no_lodging_search');
    if (kind === 'multi-city' || lodging.requiredCities.length > 1) names.add('no_cross_region_round_trip');
    if (item.expected.budget) { names.add('budget_ok'); names.add('budget_checkable'); }
  }
  return [...[...names].map((name) => ({ name, value: 0 })), ...(live.length ? [
    { name: 'live_checks_pass', value: 0 }, { name: 'live_assertion_rate', value: 0 },
    { name: 'live_assertion_count', value: live.length }, { name: 'live_assertion_passed', value: 0 },
  ] : [])];
}

function hasInventedHotel(out: TurnOutput): boolean {
  const hotels = [...out.next.stays?.items ?? [], ...out.next.results.filter((g) => g.panel === 'hotels').flatMap((g) => g.items)];
  const providerNames = out.toolResults.filter((r) => !r.isError).flatMap((r) => {
    try {
      const parsed = z.object({ hotels: z.array(z.object({ name: z.string() })) }).safeParse(JSON.parse(r.content));
      return parsed.success ? parsed.data.hotels.map((h) => h.name) : [];
    } catch { return []; }
  });
  const names = [...providerNames, ...hotels.flatMap((h) => [h.title.original, ...h.title.translation ? [h.title.translation] : []])];
  let dayIndex = -1;
  return out.draft.split('\n').some((line) => {
    const plain = line.normalize('NFKC').replace(/[*_`]/g, '').replace(/^\s*[-•]\s*/, '').trim();
    const heading = /^(?:#+\s*)?(?:Day\s*(\d+)|第\s*(\d+)\s*天|D(\d+)\b)/i.exec(plain);
    if (heading) dayIndex = Number(heading[1] ?? heading[2] ?? heading[3]) - 1;
    if (dayIndex < 0 && plain.startsWith('住宿')) return false;
    const night = /^(?:Tonight|Overnight(?: stay)?|今晚(?:住宿)?|住宿)\s*[:：]\s*(.+)$/i.exec(plain) ?? /^Stay at\s+(.+)$/i.exec(plain);
    if (!night) return false;
    const choice = night[1];
    const generic = choice.replace(/\([^)]*\)/g, '').trim();
    if (/^(?:(?:Tokyo|Osaka|Kyoto|Nara|东京|東京|大阪|京都|奈良)\s*)?(?:hotel|ryokan|酒店|旅馆|旅館)$/i.test(generic)
      || /^(?:无(?:住宿)?|无需住宿|不需要住宿|不住宿|none|n\/a)$/i.test(generic)
      || /no (?:hotel|overnight)|unavailable|already booked|已(?:经|自行)?(?:预)?订|自(?:行)?(?:预)?订|住宿待定|暂不指定酒店|实时(?:酒店)?数据.*(?:暂|未|不可用|没有)|(?:酒店|住宿).*(?:暂无|暂未|未返回|未查到|未搜到|没有查到|不可用|无法推荐)|(?:未搜到|未取到|没有找到|没有可推荐).*(?:酒店|住宿|房源)/i.test(choice)) return false;
    const linked = hotels.find((h) => h.ref === out.next.days[dayIndex]?.stayRef);
    const candidates = linked ? [linked.title.original, ...linked.title.translation ? [linked.title.translation] : [], ...names] : names;
    // A bilingual name is one choice; separate alternatives must each be grounded.
    return choice.split(/\s+(?:or|and)\s+|或者|或入住/i).some((name) => !candidates.some((known) => hotelNameKey(name).includes(hotelNameKey(known))));
  });
}

function hotelNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

const SearchArgsSchema = z.object({
  place: z.string(), checkInParam: z.object({ checkInDate: z.string().date(), stayNights: z.number().int().positive(), adultCount: z.number().int().positive() }),
});

function lodgingArgsOk(item: ItineraryEntry, out: TurnOutput, lodging: LodgingExpectation): boolean {
  const allCalls = out.toolCalls.filter((c) => c.name.endsWith('searchHotels'));
  if (lodging.searchedNights.length === 0) return allCalls.length === 0;
  const calls = allCalls.filter((c) => !isSupersededHotelResult(out.next.lodging, c.args));
  if (!calls.length) return false;
  const parsed = calls.map((call) => SearchArgsSchema.safeParse(call.args));
  if (parsed.some((p) => !p.success)) return false;
  const searches = parsed.flatMap((p) => p.success ? [p.data] : []);
  const r = out.next.requirements;
  if (!r.departureDate || !r.returnDate || !r.travelers) return false;
  const expectedDates = new Set(lodging.searchedNights.map((i) => dateAfter(r.departureDate!, i)));
  const searchedDates = new Set<string>();
  if (!lodging.requiredCities.every((city) => searches.some((s) => normalizeStayCity(s.place, 'en') === city))) return false;
  if (item.id.endsWith('lodging-area') && !searches.every((s) => /ueno|上野/i.test(s.place))) return false;
  return searches.every(({ place, checkInParam: p }) => {
    const start = Date.parse(p.checkInDate);
    const end = start + p.stayNights * 86_400_000;
    // searchHotels takes adults per room and has no room count, so a party above two may search double rooms
    // (2 per room) or rooms for everyone; parties of one or two search their own size.
    const perRoomOk = r.travelers! > 2 ? p.adultCount >= 2 && p.adultCount <= r.travelers! : p.adultCount === r.travelers;
    if (!perRoomOk || start < Date.parse(r.departureDate!) || end > Date.parse(r.returnDate!)) return false;
    if (!lodging.allowedCities.has(normalizeStayCity(place, 'en'))) return false;
    for (let i = 0; i < p.stayNights; i++) {
      const date = dateAfter(p.checkInDate, i);
      if (!expectedDates.has(date)) return false;
      searchedDates.add(date);
    }
    return true;
  }) && searchedDates.size === expectedDates.size;
}
