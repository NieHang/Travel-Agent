import { z } from 'zod';
import type { ResultGroup } from '@autix/contracts';

const StaySchema = z.object({
  city: z.string().min(1),
  checkIn: z.string().date(),
  nights: z.number().int().positive(),
  refs: z.array(z.string()),
});
export const LodgingSchema = z.array(StaySchema);
export type Lodging = z.infer<typeof LodgingSchema>;

export type StaySegmentSummary = {
  city: string | null;
  nights: number;
  own: boolean;
};

const SearchSchema = z.object({
  place: z.string().trim().min(1),
  checkInParam: z.object({ checkInDate: StaySchema.shape.checkIn, stayNights: StaySchema.shape.nights }),
});

const DAY_MS = 86_400_000;
const CJK_ONLY = /[\p{Script=Han}]/u;
const ASCII_LETTER = /[A-Za-z]/;

const CITY_RULES: readonly { pattern: RegExp; en: string; zh: string }[] = [
  { pattern: /\b(?:tokyo|ueno|asakusa|senso-ji|sensoji|shinjuku|shibuya|ginza|shinagawa|ikebukuro|marunouchi|kanda|roppongi|akihabara|odaiba|narita|haneda)\b|东京|東京|上野|浅草|淺草|新宿|涩谷|渋谷|银座|銀座|品川|池袋|丸之内|秋叶原|成田|羽田/i, en: 'Tokyo', zh: '东京' },
  { pattern: /\b(?:osaka|namba|umeda|shinsaibashi|dotonbori|tennoji|shin-osaka|shinosaka)\b|大阪|难波|難波|梅田|心斋桥|心斎橋|道顿堀|道頓堀|天王寺|新大阪/i, en: 'Osaka', zh: '大阪' },
  { pattern: /\b(?:kyoto|gion|arashiyama|higashiyama|fushimi|kiyomizu|kawaramachi|karasuma)\b|京都|祇园|祇園|岚山|嵐山|东山|東山|伏见|清水寺|河原町|乌丸|烏丸/i, en: 'Kyoto', zh: '京都' },
  { pattern: /\bnara\b|奈良/i, en: 'Nara', zh: '奈良' },
  { pattern: /\b(?:fukuoka|hakata|tenjin)\b|福冈|福岡|博多|天神/i, en: 'Fukuoka', zh: '福冈' },
  { pattern: /\b(?:sapporo|susukino|odori)\b|札幌|薄野/i, en: 'Sapporo', zh: '札幌' },
  { pattern: /\bhakone\b|箱根/i, en: 'Hakone', zh: '箱根' },
  { pattern: /\bkamakura\b|镰仓|鎌倉/i, en: 'Kamakura', zh: '镰仓' },
  { pattern: /\bkobe\b|神户|神戸/i, en: 'Kobe', zh: '神户' },
  { pattern: /\bnagoya\b|名古屋/i, en: 'Nagoya', zh: '名古屋' },
  { pattern: /\bhiroshima\b|广岛|広島/i, en: 'Hiroshima', zh: '广岛' },
  { pattern: /\b(?:okinawa|naha)\b|冲绳|沖縄|那霸|那覇/i, en: 'Okinawa', zh: '冲绳' },
];

export function normalizeStayCity(place: string, forceLocale?: 'zh' | 'en'): string {
  const cleaned = place.replace(/[,，、\s-]*(?:Japan|日本)$/i, '').trim();
  if (!cleaned) return '';
  const useZh = forceLocale ? forceLocale === 'zh' : CJK_ONLY.test(cleaned) && !ASCII_LETTER.test(cleaned);
  for (const rule of CITY_RULES) {
    if (rule.pattern.test(cleaned)) return useZh ? rule.zh : rule.en;
  }
  return cleaned;
}

function cityKey(city: string): string {
  return normalizeStayCity(city, 'en').toLowerCase();
}

export function dateAfter(date: string, nights: number): string {
  return new Date(Date.parse(date) + nights * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS);
}

function parseHotelSearch(args: unknown): { place: string; city: string; checkIn: string; nights: number } | null {
  const parsed = SearchSchema.safeParse(args);
  if (!parsed.success) return null;
  const { place, checkInParam: { checkInDate: checkIn, stayNights: nights } } = parsed.data;
  const city = normalizeStayCity(place);
  return city ? { place, city, checkIn, nights } : null;
}

export function validateHotelSearch(
  args: unknown,
  dates?: { departureDate?: string | null; returnDate?: string | null },
): string | null {
  const parsed = SearchSchema.safeParse(args);
  if (!parsed.success || !dates) return null;
  const { checkInDate: checkIn, stayNights: nights } = parsed.data.checkInParam;
  const { departureDate, returnDate } = dates;
  if (departureDate && returnDate && departureDate === returnDate) {
    return 'Invalid searchHotels call: this is a same-day trip with 0 overnight stays; do not search hotels.';
  }
  const checkOut = dateAfter(checkIn, nights);
  if (departureDate && checkIn < departureDate) {
    return `Invalid searchHotels checkInDate ${checkIn}: must be on or after departureDate ${departureDate}. Adjust checkInParam to fit [${departureDate}, ${returnDate ?? checkOut}) and retry.`;
  }
  if (returnDate && checkOut > returnDate) {
    return `Invalid searchHotels stay window ${checkIn}..${checkOut} (${nights} nights): check-out exceeds returnDate ${returnDate}. Adjust checkInDate or stayNights to fit [${departureDate ?? checkIn}, ${returnDate}) and retry.`;
  }
  return null;
}

export function recordHotelSearch(plan: Lodging | null, args: unknown): Lodging | null {
  const parsed = parseHotelSearch(args);
  if (!parsed) return null;
  const { city, checkIn, nights } = parsed;
  const newEnd = dateAfter(checkIn, nights);
  const kept: Lodging = [];
  let inheritedRefs: string[] = [];
  for (const old of plan ?? []) {
    const oldEnd = dateAfter(old.checkIn, old.nights);
    if (oldEnd <= checkIn || old.checkIn >= newEnd) {
      kept.push(old);
      continue;
    }
    if (cityKey(old.city) === cityKey(city)) {
      inheritedRefs = [...new Set([...inheritedRefs, ...old.refs])];
    }
    if (old.checkIn < checkIn) {
      kept.push({ ...old, nights: daysBetween(old.checkIn, checkIn) });
    }
    if (oldEnd > newEnd) {
      kept.push({ ...old, checkIn: newEnd, nights: daysBetween(newEnd, oldEnd) });
    }
  }
  const stay = { city, checkIn, nights, refs: inheritedRefs };
  return [...kept, stay].sort((a, b) => a.checkIn.localeCompare(b.checkIn));
}

export function coveringStay(plan: Lodging, date: string) {
  return plan.find(stay => stay.checkIn <= date && date < dateAfter(stay.checkIn, stay.nights));
}

export function isSupersededHotelResult(plan: Lodging | null, args: unknown): boolean {
  if (!plan?.length) return false;
  const parsed = parseHotelSearch(args);
  if (!parsed) return false;
  for (let i = 0; i < parsed.nights; i++) {
    const stay = coveringStay(plan, dateAfter(parsed.checkIn, i));
    if (!stay || cityKey(stay.city) === cityKey(parsed.city)) return false;
  }
  return true;
}

function matchingStayCheckIns(plan: Lodging, args: unknown): string[] {
  const parsed = parseHotelSearch(args);
  if (!parsed) return [];
  const matched = new Set<string>();
  for (let i = 0; i < parsed.nights; i++) {
    const stay = coveringStay(plan, dateAfter(parsed.checkIn, i));
    if (stay && cityKey(stay.city) === cityKey(parsed.city)) matched.add(stay.checkIn);
  }
  return [...matched];
}

export function allowedStayRefs(
  plan: Lodging | null,
  departureDate: string | null | undefined,
  nightIndex: number,
): ReadonlySet<string> | null {
  if (!plan || !departureDate) return null;
  const stay = coveringStay(plan, dateAfter(departureDate, nightIndex));
  return stay ? new Set(stay.refs) : new Set();
}

export function lodgingNote(
  plan: Lodging,
  dates?: { departureDate?: string | null; returnDate?: string | null },
): string {
  const departureDate = dates?.departureDate;
  const returnDate = dates?.returnDate;
  const start = departureDate ?? plan[0].checkIn;
  const dayOf = (date: string) => daysBetween(start, date) + 1;
  const formatted = plan.map(s => `${s.city}, check-in ${s.checkIn}, check-out ${dateAfter(s.checkIn, s.nights)}`);
  const ends = plan.map(s => {
    const days = Array.from({ length: s.nights }, (_, i) => `Day ${dayOf(s.checkIn) + i}`);
    return `${days.join(', ')} ${s.nights === 1 ? 'ends' : 'end'} in ${s.city}`;
  });
  const moves = plan.slice(1).flatMap((s, i) => {
    const prev = plan[i];
    if (cityKey(prev.city) === cityKey(s.city) || dateAfter(prev.checkIn, prev.nights) !== s.checkIn) return [];
    return [`Move from ${prev.city} to ${s.city} on Day ${dayOf(s.checkIn)} (you may visit an en-route city along the corridor on that day with luggage forwarded ahead).`];
  });
  const totalNights = departureDate && returnDate ? daysBetween(departureDate, returnDate) : null;
  const uncovered = totalNights !== null && totalNights > 0
    ? Array.from({ length: totalNights }, (_, i) => {
        const date = dateAfter(departureDate!, i);
        return coveringStay(plan, date) ? null : `${date} (Day ${i + 1})`;
      }).filter((v): v is string => v !== null)
    : [];
  const uncoveredNote = uncovered.length > 0
    ? [`Unsearched nights: ${uncovered.join(', ')}. Unless the traveler stated their own lodging for those nights, call searchHotels and show_results to cover them before writing the draft; otherwise leave them without a hotel.`]
    : [];
  return [
    `[Server note, not from the user] Stay plan from hotel searches: ${formatted.join('; ')}.`,
    "The app writes the stays line above the Overview and every day's hotel.",
    'Do not state nights per city or the number of hotel changes anywhere.',
    `Where each day ends: ${ends.join('; ')}.`,
    ...moves,
    "A same-base day trip returns to that night's city; never make cross-region round trips such as Tokyo ↔ Kyoto.",
    ...uncoveredNote,
  ].join(' ');
}

export function summarizeStays(
  plan: Lodging,
  locale: 'zh' | 'en',
  context?: {
    departureDate?: string | null;
    returnDate?: string | null;
    days?: readonly { title: string; stayRef: string | null }[];
  },
): { segments: StaySegmentSummary[]; hotelChanges: number } {
  const departureDate = context?.departureDate;
  const returnDate = context?.returnDate;
  const totalNights = departureDate && returnDate ? daysBetween(departureDate, returnDate) : 0;
  const segments: StaySegmentSummary[] = [];

  if (totalNights > 0 && departureDate) {
    for (let i = 0; i < totalNights; i++) {
      const stay = coveringStay(plan, dateAfter(departureDate, i));
      const title = context?.days?.[i]?.title;
      const inferred = !stay && title ? CITY_RULES.find(r => r.pattern.test(title)) : undefined;
      const city = stay ? normalizeStayCity(stay.city, locale) : inferred ? (locale === 'zh' ? inferred.zh : inferred.en) : null;
      const own = !stay;
      const prev = segments.at(-1);
      if (prev && prev.own === own && (prev.city === city || (own && (prev.city === null || city === null)))) {
        if (prev.city === null) prev.city = city;
        prev.nights += 1;
      } else {
        segments.push({ city, nights: 1, own });
      }
    }
  } else {
    for (const stay of plan) segments.push({ city: normalizeStayCity(stay.city, locale), nights: stay.nights, own: false });
  }

  const refs = (context?.days ?? [])
    .slice(0, totalNights > 0 ? totalNights : Math.max(0, (context?.days?.length ?? 1) - 1))
    .map(d => d.stayRef)
    .filter((ref): ref is string => ref !== null);

  let hotelChanges = 0;
  if (refs.length > 0) {
    for (let i = 1; i < refs.length; i++) {
      if (refs[i] !== refs[i - 1]) hotelChanges += 1;
    }
  } else {
    const hotelRuns = segments.filter(s => !s.own);
    hotelChanges = Math.max(0, hotelRuns.length - 1);
  }
  return { segments, hotelChanges };
}

export function assignLodging(
  plan: Lodging,
  departureDate: string | null | undefined,
  named: (string | null)[],
  returnDate?: string | null,
): (string | null)[] {
  const nights = named.map((_, i) => departureDate ? coveringStay(plan, dateAfter(departureDate, i)) : undefined);
  const winners = new Map<string, string | null>();
  for (const stay of plan) {
    const votes = new Map<string, number>();
    for (const [i, ref] of named.entries()) {
      if (nights[i] === stay && ref !== null && stay.refs.includes(ref)) {
        votes.set(ref, (votes.get(ref) ?? 0) + 1);
      }
    }
    const [winner] = stay.refs.toSorted((a, b) => (votes.get(b) ?? 0) - (votes.get(a) ?? 0));
    winners.set(stay.checkIn, winner ?? null);
  }
  return nights.map((stay, i) => {
    if (stay) return winners.get(stay.checkIn) ?? null;
    if (departureDate && returnDate && dateAfter(departureDate, i) >= returnDate) return null;
    return named[i];
  });
}

export function syncLodgingRefs(
  lodging: Lodging | null,
  mergedStays: ResultGroup,
  addedRefs: ReadonlyMap<string, string>,
  sourcesByCardRef: ReadonlyMap<string, string>,
  results: readonly { callId: string; args: unknown }[],
): Lodging | null {
  if (!lodging) return null;
  const byCall = new Map(results.map(r => [r.callId, r.args]));
  const refsByStay = new Map(lodging.map(s => [s.checkIn, new Set(s.refs)]));
  for (const [cardRef, stayRef] of addedRefs) {
    const source = sourcesByCardRef.get(cardRef);
    const args = source ? byCall.get(source) : undefined;
    if (args === undefined) continue;
    for (const checkIn of matchingStayCheckIns(lodging, args)) {
      refsByStay.get(checkIn)?.add(stayRef);
    }
  }
  const kept = new Set(mergedStays.items.map(item => item.ref));
  return lodging.map(stay => ({
    ...stay,
    refs: [...(refsByStay.get(stay.checkIn) ?? [])].filter(ref => kept.has(ref)),
  }));
}
