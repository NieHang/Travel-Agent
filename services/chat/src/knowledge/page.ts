import { load } from 'js-yaml';
import { z } from 'zod';
import { ClosedSchema, closedDaysOnTrip, formatClosedDays } from './closures.js';

const name = z.string().trim().min(1);
const fields = z.object({
  title: name, names: z.object({ zh: name, ja: name }), aliases: name.array().default([]), updated: z.string().date(),
  /** Where the page's photo came from; the file itself is clients/chat-web/public/places/<page id>.webp. */
  image: z.object({ source: z.string().url().optional(), credit: name }).strict().optional(),
});
const frontmatter = z.discriminatedUnion('type', [
  fields.extend({ type: z.literal('place'), placeId: name.optional(), closed: ClosedSchema.optional() }).strict(),
  fields.extend({ type: z.enum(['city', 'area', 'topic', 'curated']) }).strict(),
]);

export function parsePage(id: string, text: string) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!header) throw new Error('Missing wiki frontmatter');
  const meta = frontmatter.parse(load(header[1]));
  const body = text.slice(header[0].length).replaceAll('\r\n', '\n').trim();
  const links = [...body.matchAll(/\[\[([^\]\n]+)\]\]/g)].map(match => match[1]);
  const rendered = `# ${meta.title} (${meta.names.zh} / ${meta.names.ja})\n${body}`;
  const cleanBody = stripCitations(body);
  const practicalFacts = extractScheduleFacts(body);
  return { ...meta, id, body, links, rendered, cleanBody, practicalFacts };
}

export type WikiPage = ReturnType<typeof parsePage>;

export { nameKey, pageNames } from './names.js';

const ACCESS_LINE = /^(?:Rail access|Bus access|Access is by|From Kyoto Station):/i;
const SCHEDULE_FACT = /\b(?:hours?|open|clos(?:ed|es|ing)|last (?:entry|admission)|application|book|reserva|holidays?|repairs?|Mondays?|Tuesdays?|Wednesdays?|Thursdays?|Fridays?|Saturdays?|Sundays?|24 hours)\b|\d{1,2}:\d{2}|\d{4}-\d{2}-\d{2}/i;

function stripCitations(text: string): string {
  return text
    .split('\n')
    .filter(line => !/^\[\^[\w-]+\]:\s/.test(line.trim()))
    .map(line => line.replace(/\[\^[\w-]+\]/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractScheduleFacts(body: string): string[] {
  const lines = body.split('\n');
  const start = lines.findIndex(line => line.trim() === '## Practical');
  if (start < 0) return [];
  const out: string[] = [];
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (/^#{1,6}\s/.test(line)) break;
    if (!line.startsWith('- ')) continue;
    const fact = line.slice(2).replace(/\[\^[\w-]+\]/g, '').trim();
    if (!ACCESS_LINE.test(fact) && SCHEDULE_FACT.test(fact)) out.push(fact);
  }
  return out;
}

export function surfacedPlaceIds(root: WikiPage, library: ReadonlyMap<string, WikiPage>): string[] {
  if (root.type !== 'city' && root.type !== 'area') return [];
  const prefix = `${root.id.split('/')[0]}/`;
  const seen = new Set<string>();
  return root.links.filter(id => {
    if (seen.has(id) || !id.startsWith(prefix)) return false;
    seen.add(id);
    return library.get(id)?.type === 'place';
  });
}

export function readerText(page: WikiPage, library: ReadonlyMap<string, WikiPage>, dates: readonly string[] = []): string {
  const closedBanner = page.type === 'place' ? closedDaysOnTrip(page.closed, dates) : [];
  const header = `# ${page.title} (${page.names.zh} / ${page.names.ja})`;
  const body = page.cleanBody;
  const base = closedBanner.length
    ? `${header}\nCLOSED during this trip: ${formatClosedDays(closedBanner)}. Do not schedule this place on those days.\n${body}`
    : `${header}\n${body}`;
  const places = surfacedPlaceIds(page, library)
    .map(id => library.get(id))
    .filter((item): item is Extract<WikiPage, { type: 'place' }> => item?.type === 'place');
  const closedSights = places.flatMap(place => {
    const days = closedDaysOnTrip(place.closed, dates);
    return days.length ? [`- [[${place.id}]] (${place.title}): closed ${formatClosedDays(days)}.`] : [];
  });
  const summaries = places.flatMap(place => {
    const facts = place.practicalFacts;
    return facts.length ? [`- [[${place.id}]] (${place.title}): ${facts.join(' ')}`] : [];
  });
  const sections = [base];
  if (closedSights.length) sections.push(`## Closed during this trip (do not schedule on these days)\n${closedSights.join('\n')}`);
  if (summaries.length) sections.push(`## Linked sights: schedules and closures\n${summaries.join('\n')}`);
  return sections.join('\n\n');
}
