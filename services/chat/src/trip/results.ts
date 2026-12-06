import { z } from 'zod';
import {
  LocalizedTextSchema,
  PanelSchema,
  type LocalizedText,
  type ResultGroup,
  type ResultItem,
} from '@autix/contracts';

export interface ToolResult {
  /** Stable result id within the itinerary (t1, t2…); show_results items cite it as `source`. */
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  content: string;
  isError: boolean;
}
export const ToolResultSchema = z.object({
  callId: z.string(),
  tool: z.string(),
  args: z.record(z.unknown()),
  content: z.string(),
  isError: z.boolean(),
});

export const SHOW_RESULTS = 'show_results';
/** Keeps show_results short: long payloads made DeepSeek emit malformed JSON. */
const MAX_AMENITIES = 8;

// Copied fields are optional: for a hotel with a hotelId the server fills them from the tool result.
const ResultItemInputSchema = z.object({
  source: z.string().describe('source of the tool result that contains this item, e.g. "t1"'),
  id: z.string().nullable().describe('provider ID, e.g. hotelId, copied exactly'),
  title: LocalizedTextSchema,
  address: LocalizedTextSchema.nullish(),
  price: z.object({ amount: z.number().nonnegative(), currency: z.string().max(10) }).nullish(),
  rating: z.number().min(0).max(10).nullish(),
  url: z.string().url().nullish(),
  image: z.string().url().nullish(),
  details: z.array(z.object({ label: z.string().max(50), value: LocalizedTextSchema })).max(6).default([]),
  amenities: z.array(LocalizedTextSchema).max(MAX_AMENITIES).default([]),
  summary: z.string().max(500).nullable(),
});
export const ShowResultsInputSchema = z.object({
  panel: PanelSchema.nullable(),
  items: z.array(ResultItemInputSchema).max(10),
});
export type ShowResultsInput = z.infer<typeof ShowResultsInputSchema>;
type ResultItemInput = ShowResultsInput['items'][number];

export const SHOW_RESULTS_RULES = `Show items from tool results as cards.
- A hotel with a hotelId: send only source, id, title, amenities and summary. The server fills its address,
  price, rating, url and image from the cited result; do not send them or details.
- Any other item: also copy address, price, rating, url, image and details from the cited result.
- Copy id, url, image, currency and every \`original\` exactly as they appear in the cited tool result:
  same characters, no units, no translation, no reformatting.
- Put a \`translation\` next to an original only when it is not in the user's language; otherwise null.
  Never put translated text in \`original\`.
- A hotel's title.original is its name in the user's language: name for Chinese, nameEn (when present) for English.
- Put units and the user's language in the label instead, e.g. { label: "Distance (m)", value: { original: "850", translation: null } }.
- price.amount and rating are numbers taken from the result, not converted.
- amenities: at most ${MAX_AMENITIES} facilities or amenities the result lists for the item (e.g. hotelAmenities,
  facilities, tags that name a facility), one entry each, only those that matter for the user's
  request (e.g. family facilities for a family trip). Do not add amenities the result does not list.
- Comparisons and opinions go only in summary.
- source is the \`source\` of the tool result that contains the item, e.g. "t1" (not the tool name).`;

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

function leaves(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'number') return [String(value)];
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (value && typeof value === 'object') return Object.values(value).flatMap(leaves);
  return [];
}

function tryParseJson(content: string): unknown {
  const first = content.trimStart()[0];
  if (first !== '{' && first !== '[' && first !== '"') return undefined;
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

type PreparedContent = {
  raw: string;
  parsed: unknown;
  haystacks: readonly string[] | null;
  hotelsById: ReadonlyMap<string, CompactHotel> | null;
};

function prepareContent(content: string): PreparedContent {
  const parsed = tryParseJson(content);
  let hotelsById: Map<string, CompactHotel> | null = null;
  const list = parsed !== undefined ? CompactHotelsSchema.safeParse(parsed) : null;
  if (list?.success) {
    hotelsById = new Map();
    for (const raw of list.data.hotels) {
      const hotel = CompactHotelSchema.safeParse(raw);
      if (hotel.success) hotelsById.set(String(hotel.data.hotelId), hotel.data);
    }
  }
  return { raw: content, parsed, haystacks: null, hotelsById };
}

function getHaystacks(prepared: PreparedContent): readonly string[] {
  if (prepared.haystacks) return prepared.haystacks;
  const haystacks = [normalize(prepared.raw)];
  if (prepared.parsed !== undefined) {
    const flat = normalize(leaves(prepared.parsed).join('\n'));
    if (flat && flat !== haystacks[0]) haystacks.push(flat);
  }
  prepared.haystacks = haystacks;
  return haystacks;
}

function appearsInHaystacks(haystacks: readonly string[], value: string): boolean {
  const needle = normalize(value);
  if (!needle) return false;
  const escaped = normalize(JSON.stringify(value).slice(1, -1));
  return haystacks.some((haystack) => haystack.includes(needle) || haystack.includes(escaped));
}

function plainAppears(haystack: string, value: string): boolean {
  const needle = normalize(value);
  return needle.length > 0 && normalize(haystack).includes(needle);
}

/** True when `value` occurs in the tool content as raw, JSON-escaped or JSON-decoded text. */
export function appears(content: string, value: string): boolean {
  const needle = normalize(value);
  if (!needle) return false;
  const parsed = tryParseJson(content);
  const haystacks = parsed !== undefined ? [normalize(content), normalize(leaves(parsed).join('\n'))] : [normalize(content)];
  return appearsInHaystacks(haystacks, value);
}

export function hasNumber(content: string, n: number): boolean {
  for (const match of content.matchAll(/-?\d+(?:\.\d+)?/g))
    if (Number(match[0]) === n) return true;
  return false;
}

function localized(original: string, translation: string | null): LocalizedText {
  const text = translation?.trim() ? translation : null;
  return { original, translation: text === original ? null : text };
}

function groundText(text: LocalizedText, haystacks: readonly string[]): LocalizedText | null {
  return appearsInHaystacks(haystacks, text.original) ? localized(text.original, text.translation) : null;
}

type GroundedItem = Omit<ResultItem, 'ref'>;

/**
 * Builds cards from the cited, successful tool result. A hotel found by id takes its facts from the
 * hotel's record; any other item keeps only the copied fields whose values occur in the result.
 */
export function groundResultsDetailed(
  input: ShowResultsInput,
  results: ToolResult[],
  sourceByRef?: Map<string, string>,
): { group: ResultGroup; droppedIndices: number[] } {
  const rawByCall = new Map(results.filter((r) => !r.isError).map((r) => [r.callId, r.content]));
  const preparedByCall = new Map<string, PreparedContent>();
  const items: ResultItem[] = [];
  const droppedIndices: number[] = [];
  for (const [index, item] of input.items.entries()) {
    const content = rawByCall.get(item.source);
    if (content === undefined) {
      droppedIndices.push(index);
      continue;
    }
    let prepared = preparedByCall.get(item.source);
    if (!prepared) {
      prepared = prepareContent(content);
      preparedByCall.set(item.source, prepared);
    }
    const hotel = item.id !== null ? (prepared.hotelsById?.get(item.id) ?? null) : null;
    const grounded = hotel ? fromHotel(item, hotel) : fromCopy(item, prepared);
    if (!grounded) {
      droppedIndices.push(index);
      continue;
    }
    const ref = `r${items.length + 1}`;
    items.push({ ref, ...grounded });
    sourceByRef?.set(ref, item.source);
  }
  return { group: { panel: input.panel, items }, droppedIndices };
}

export function groundResults(input: ShowResultsInput, results: ToolResult[], sourceByRef?: Map<string, string>): ResultGroup {
  return groundResultsDetailed(input, results, sourceByRef).group;
}

// The hotel shape compactToolContent emits; a record that does not fit falls back to copy-and-check.
const CompactHotelSchema = z.object({
  hotelId: z.number(),
  name: z.string().min(1).max(300),
  nameEn: z.string().min(1).max(300).nullish(),
  address: z.string().min(1).max(300).optional(),
  starRating: z.number().min(0).max(10).optional(),
  lowestPrice: z.string().nullable(),
  hotelAmenities: z.array(z.string()),
  tags: z.array(z.string()),
  imageUrl: z.string().url().nullable(),
  bookingUrl: z.string().url().optional(),
});
type CompactHotel = z.infer<typeof CompactHotelSchema>;
const CompactHotelsSchema = z.object({ hotels: z.array(z.unknown()) });
/** compactToolContent writes lowestPrice as `${amount} ${currency}`. */
const LOWEST_PRICE = /^(\d+(?:\.\d+)?) (\S{1,10})$/;

/**
 * The title must name the hotel the id points at, so a mixed-up id drops the card. English titles use nameEn and
 * Chinese ones name (SHOW_RESULTS_RULES), so the card keeps the provider name the title matched, an exact match first.
 */
function fromHotel(item: ResultItemInput, hotel: CompactHotel): GroundedItem | null {
  const names = [hotel.name, hotel.nameEn].filter((n): n is string => Boolean(n));
  const title = normalize(item.title.original);
  const name =
    names.find((n) => normalize(n) === title) ??
    names.find((n) => title.length >= Math.ceil(normalize(n).length * 0.4) && plainAppears(n, item.title.original));
  if (!name) return null;
  const price = hotel.lowestPrice?.match(LOWEST_PRICE);
  const listed = [...hotel.hotelAmenities, ...hotel.tags].map(normalize);
  return {
    id: item.id,
    title: localized(name, item.title.translation),
    address: hotel.address ? { original: hotel.address, translation: null } : null,
    price: price ? { amount: Number(price[1]), currency: price[2] } : null,
    rating: hotel.starRating ?? null,
    url: hotel.bookingUrl ?? null,
    image: hotel.imageUrl,
    details: [],
    amenities: item.amenities.flatMap((a) => {
      const needle = normalize(a.original);
      return needle && listed.some((entry) => entry.includes(needle)) ? [localized(a.original, a.translation)] : [];
    }),
    summary: item.summary,
  };
}

function fromCopy(item: ResultItemInput, prepared: PreparedContent): GroundedItem | null {
  const content = prepared.raw;
  const haystacks = getHaystacks(prepared);
  const title = groundText(item.title, haystacks);
  if (!title) return null;
  const exact = (value: string | null | undefined) => (value && appearsInHaystacks(haystacks, value) ? value : null);
  return {
    id: exact(item.id),
    title,
    address: item.address ? groundText(item.address, haystacks) : null,
    price:
      item.price && hasNumber(content, item.price.amount) && appearsInHaystacks(haystacks, item.price.currency)
        ? item.price
        : null,
    rating: typeof item.rating === 'number' && hasNumber(content, item.rating) ? item.rating : null,
    url: exact(item.url),
    image: exact(item.image),
    details: item.details.flatMap((d) => {
      const value = groundText(d.value, haystacks);
      return value ? [{ label: d.label, value }] : [];
    }),
    amenities: item.amenities.flatMap((a) => {
      const text = groundText(a, haystacks);
      return text ? [text] : [];
    }),
    summary: item.summary,
  };
}
