import { z } from 'zod';
import { PaceSchema, type NightRange, type Pace, type ResultGroup, type ResultItem } from '@autix/contracts';

import { copy } from './copy.js';
import type { Lodging } from './lodging.js';

type Locale = 'zh' | 'en';

export const StopSchema = z.object({
  name: z.string().min(1).max(200),
  note: z.string().max(500).nullable(),
  time: z.string().max(50).nullable(),
  hours: z.string().max(500).nullable(),
  /** "HH:MM" when the model follows the prompt; anything else never counts as late. */
  closes: z.string().max(20).nullable(),
  transit: z.string().max(500).nullable(),
});
// Older stored stops omit these keys. The strict model schema above requires them.
const StoredStopSchema = StopSchema.extend({
  hours: StopSchema.shape.hours.default(null),
  closes: StopSchema.shape.closes.default(null),
  transit: StopSchema.shape.transit.default(null),
});
export type Stop = z.infer<typeof StopSchema>;

/** One day of the draft as the model wrote it, minus its hotel line (rendered from stayRef). */
export const PlanDaySchema = z.object({
  /** "Day 3 | Nijo Castle · Nishiki Market (light)", without markdown decoration. */
  title: z.string().min(1).max(300),
  body: z.string().max(6000),
  stops: z.array(StoredStopSchema).max(20),
  /** The hotel for the night after this day: a ref into `stays`, or null. */
  stayRef: z.string().nullable(),
});
export type PlanDay = z.infer<typeof PlanDaySchema>;

/**
 * The itinerary part of TripState. The full markdown is never stored: renderPlan derives it.
 * `preamble` is null until there is a draft. Every non-null stayRef names an item in `stays`.
 */
export type Plan = {
  preamble: string | null;
  days: PlanDay[];
  footer: string;
  lodging: Lodging | null;
  stays: ResultGroup | null;
  requirements?: { departureDate?: string; returnDate?: string };
};

type DraftDay = Omit<PlanDay, 'stops'>;
export type Draft = { preamble: string; days: DraftDay[]; footer: string };

const DAY_HEADER = /^[#*\s]*(?:Day\s*\d+|第\s*\d+\s*天)(?=\s*(?:[|｜:：*]|$))/i;
const { light, standard, tiring } = PaceSchema.enum;
const PACE_WORDS = new Map<string, Pace>([
  [light, light], ['轻松', light],
  [standard, standard], ['标准', standard],
  [tiring, tiring], ['较累', tiring],
]);

export function dayHeading(title: string): { heading: string; pace: Pace | null } {
  if (!DAY_HEADER.test(title)) return { heading: title, pace: null };
  const heading = title.replace(DAY_HEADER, '').replace(/^[\s|｜:：*]+/, '').trimEnd();
  const suffix = /\s*(?:\(([^()]*)\)|（([^（）]*)）)$/.exec(heading);
  const pace = suffix && PACE_WORDS.get((suffix[1] ?? suffix[2]).trim().toLowerCase());
  return suffix && pace ? { heading: heading.slice(0, suffix.index), pace } : { heading, pace: null };
}

/** The hotel line the itinerary task asks for under each overnight day. */
export const STAY_LINE = /^[-*\s]*(?:Tonight|今晚|住宿)[^:：\n]{0,6}[:：]/i;
const LIST_LINE = /^\s*(?:[-*+]|\d+[.)])\s/;
const THEMATIC_BREAK = /^([-*_])(?:\s*\1){2,}$/;

/**
 * Splits model markdown into preamble, days and footer, and takes each day's hotel line out of its body.
 * The hotel is found by name, so a day can only point at a grounded stay; a hotel line that names none
 * stays in the body as text. Footer paragraphs that name a stay are dropped (see footerOf).
 */
export function parseDraft(markdown: string, stays: ResultGroup | null): Draft {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const starts = lines.flatMap((line, i) => (DAY_HEADER.test(line) ? [i] : []));
  if (!starts.length) return { preamble: markdown.trim(), days: [], footer: '' };
  const sections = starts.map((start, n) => lines.slice(start, starts[n + 1] ?? lines.length));
  const last = sections[sections.length - 1];
  const tail = trailingProse(last);
  sections[sections.length - 1] = last.slice(0, last.length - tail.length);
  return {
    preamble: lines.slice(0, starts[0]).join('\n').trim(),
    days: sections.map(([header, ...body]) => toDay(header, body, stays?.items ?? [])),
    footer: footerOf(tail, stays?.items ?? []),
  };
}

/** A day settles when the next header line ends. The last day and footer wait for finish. */
export function settledDraft(markdown: string, stays: ResultGroup | null): { preamble: string | null; days: Draft['days'] } {
  const draft = parseDraft(markdown.slice(0, markdown.lastIndexOf('\n') + 1), stays);
  return draft.days.length ? { preamble: draft.preamble, days: draft.days.slice(0, -1) } : { preamble: null, days: [] };
}

function toDay(header: string, body: string[], stays: ResultItem[]): DraftDay {
  const at = body.findLastIndex((line) => STAY_LINE.test(line));
  const item = at < 0 ? undefined : namedStay(body[at], stays);
  return {
    title: header.replace(/^[#*\s]+/, '').replace(/[*\s]+$/, ''),
    body: (item ? body.filter((_, i) => i !== at) : body).join('\n').trim(),
    stayRef: item?.ref ?? null,
  };
}

/** The longest stay title the line contains, so "Hotel X Annex" wins over "Hotel X". */
function namedStay(line: string, stays: ResultItem[]): ResultItem | undefined {
  const text = line.toLowerCase();
  let best: { item: ResultItem; len: number } | undefined;
  for (const item of stays) {
    const matched = [item.title.original, item.title.translation]
      .filter((t): t is string => typeof t === 'string' && t.length > 0 && text.includes(t.toLowerCase()));
    if (!matched.length) continue;
    const len = Math.max(...matched.map((t) => t.length));
    if (!best || len > best.len || (len === best.len && item.title.original.length > best.item.title.original.length)) {
      best = { item, len };
    }
  }
  return best?.item;
}

/**
 * The closing prose without paragraphs that name a stay ("About the stay: all three nights at …"). Hotel lines
 * are rendered from stayRef and no edit reaches the footer, so a hotel named here would outlive a change of hotel.
 */
function footerOf(tail: string[], stays: ResultItem[]): string {
  const kept = tail.join('\n').split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !namedStay(p, stays));
  return kept.slice(0, kept.findLastIndex((p) => !THEMATIC_BREAK.test(p)) + 1).join('\n\n');
}

/**
 * What follows the last day ("prices may change…"), from the first line after a blank line that is not a list item.
 * A list under such a line ("Hotel options:" and one hotel per item) belongs to it, not to the last day.
 */
function trailingProse(section: string[]): string[] {
  const start = section.findIndex((line, i) => i > 0 && section[i - 1].trim() === '' && line.trim() !== '' && !LIST_LINE.test(line));
  return start < 0 ? [] : section.slice(start);
}

/** The text extractStops reads for one day. */
export const dayText = (day: Pick<PlanDay, 'title' | 'body'>) => `${day.title}\n${day.body}`;

/**
 * The markdown everyone else reads: the panel fallback and the model's serverContext.plan.
 * With `numbered`, each day starts with "[D3]" so the model can cite it without counting.
 */
export function renderPlan(plan: Plan, locale: Locale, options: { numbered?: boolean } = {}): string | null {
  if (plan.preamble === null) return null;
  const days = plan.days.map((day, i) => {
    const stay = plan.stays?.items.find((s) => s.ref === day.stayRef);
    return [`${options.numbered ? `[D${i + 1}] ` : ''}**${day.title}**`, day.body, stay && stayLine(stay, locale)]
      .filter(Boolean)
      .join('\n');
  });
  const lines = plan.preamble ? plan.preamble.split('\n') : [];
  if (plan.lodging?.length) {
    const title = lines.findIndex(line => line.startsWith('#'));
    lines.splice(title + 1, 0, copy(locale).staysLine(plan.lodging, {
      departureDate: plan.requirements?.departureDate,
      returnDate: plan.requirements?.returnDate,
      days: plan.days,
    }));
  }
  return [lines.join('\n'), ...days, plan.footer].filter(Boolean).join('\n\n');
}

function stayLine(item: ResultItem, locale: Locale): string {
  const name = item.title.original;
  const price = item.price ? `${item.price.amount} ${item.price.currency}` : null;
  if (locale === 'zh') return `- 今晚：${name}${price ? `（每晚 ${price} 起）` : ''}`;
  return `- Tonight: ${name}${price ? ` (from ${price} per night)` : ''}`;
}

/** Runs of consecutive nights on the same stay (or on none); night n is the night after day n + 1. */
export function segments(plan: Pick<Plan, 'days'>): { nights: NightRange; stayRef: string | null }[] {
  const out: { nights: NightRange; stayRef: string | null }[] = [];
  for (let night = 0; night < plan.days.length - 1; night++) {
    const stayRef = plan.days[night].stayRef;
    const prev = out.at(-1);
    if (prev && prev.stayRef === stayRef) prev.nights = { from: prev.nights.from, to: night };
    else out.push({ nights: { from: night, to: night }, stayRef });
  }
  return out;
}

/** What one edit replaces. Day and night indices are 0-based and already checked against the plan. */
export type Rewrites = {
  days?: ReadonlyMap<number, Pick<PlanDay, 'title' | 'body' | 'stops'>>;
  preamble?: string;
  /** Night index → stay ref. */
  nights?: ReadonlyMap<number, string>;
};

/**
 * The only way an existing plan's days change. Days not in `rewrites` come back as the same objects, so
 * a test can assert "untouched" with toBe. A rewritten day keeps its stay unless its night is rewritten.
 */
export function splice(plan: Plan, rewrites: Rewrites): Pick<Plan, 'preamble' | 'days'> {
  const days = plan.days.map((day, i) => {
    const text = rewrites.days?.get(i);
    const stayRef = rewrites.nights?.get(i);
    if (!text && stayRef === undefined) return day;
    return { ...day, ...text, stayRef: stayRef ?? day.stayRef };
  });
  return { preamble: rewrites.preamble ?? plan.preamble, days };
}

/** Every night of a range, mapped to one stay. */
export function nightsOf(range: NightRange, stayRef: string): Map<number, string> {
  return new Map(Array.from({ length: range.to - range.from + 1 }, (_, i) => [range.from + i, stayRef]));
}

export function stripStaysLine(preamble: string): string {
  return preamble.split('\n').filter(line => !/^\s*\*\*(?:Stays|住宿)\*\*/i.test(line)).join('\n').trim();
}

/** The draft's overview line, used as the chat reply for a fresh draft. */
export function overviewLine(preamble: string | null): string | null {
  const paragraph = preamble?.split(/\n\s*\n/).find((p) => /overview|总览/i.test(p));
  const text = paragraph?.replace(/\*\*|^#+\s*/gm, '').replace(/^\s*(?:Overview|总览)\s*[:：]?\s*/i, '').trim();
  return text || null;
}

/** Hotels from several show_results calls. Refs never change, because days point at them. */
export function mergeStays(
  stays: ResultGroup | null, group: ResultGroup, inUse: ReadonlySet<string> = new Set(),
  onRef?: (cardRef: string, stayRef: string) => void,
): ResultGroup {
  const items = [...(stays?.items ?? [])];
  let next = Math.max(0, ...items.map((i) => Number(i.ref.slice(1)) || 0)) + 1;
  const added: [string, string][] = [];
  for (const item of group.items) {
    const at = item.id ? items.findIndex((i) => i.id === item.id) : -1;
    const ref = at >= 0 ? items[at].ref : `h${next++}`;
    if (at >= 0) items[at] = { ...item, ref };
    else items.push({ ...item, ref });
    added.push([item.ref, ref]);
  }
  while (items.length > 20) {
    const drop = items.findIndex((i) => !inUse.has(i.ref));
    if (drop < 0) break;
    items.splice(drop, 1);
  }
  const kept = items.slice(0, 20);
  if (onRef) {
    const keptRefs = new Set(kept.map((i) => i.ref));
    for (const [cardRef, stayRef] of added) {
      if (keptRefs.has(stayRef)) onRef(cardRef, stayRef);
    }
  }
  return { panel: 'hotels', items: kept };
}
