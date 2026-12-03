import { load } from 'js-yaml';
import { z } from 'zod';

const name = z.string().trim().min(1);
const fields = z.object({
  title: name, names: z.object({ zh: name, ja: name }), aliases: name.array().default([]), updated: z.string().date(),
  /** Where the page's photo came from; the file itself is clients/chat-web/public/places/<page id>.webp. */
  image: z.object({ source: z.string().url().optional(), credit: name }).strict().optional(),
});
const frontmatter = z.discriminatedUnion('type', [
  fields.extend({ type: z.literal('place'), placeId: name.optional() }).strict(),
  fields.extend({ type: z.enum(['city', 'area', 'topic', 'curated']) }).strict(),
]);

export function parsePage(id: string, text: string) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!header) throw new Error('Missing wiki frontmatter');
  const meta = frontmatter.parse(load(header[1]));
  const body = text.slice(header[0].length).replaceAll('\r\n', '\n').trim();
  const links = [...body.matchAll(/\[\[([^\]\n]+)\]\]/g)].map(match => match[1]);
  const rendered = `# ${meta.title} (${meta.names.zh} / ${meta.names.ja})\n${body}`;
  return { ...meta, id, body, links, rendered };
}

export type WikiPage = ReturnType<typeof parsePage>;

/** Every name a page answers to. */
export const pageNames = (page: WikiPage) => [page.title, page.names.zh, page.names.ja, ...page.aliases];

/** Names compare by letters and digits only, so "Tofuku-ji" and "tofukuji" are one name. */
export const nameKey = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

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

function scheduleFacts(page: WikiPage): string[] {
  const lines = page.body.split('\n');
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

function linkedPlaces(root: WikiPage, library: ReadonlyMap<string, WikiPage>): WikiPage[] {
  const prefix = `${root.id.split('/')[0]}/`;
  const seen = new Set<string>([root.id]);
  const queue = [...root.links];
  const places: WikiPage[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id) || !id.startsWith(prefix)) continue;
    seen.add(id);
    const page = library.get(id);
    if (!page) continue;
    if (page.type === 'place') places.push(page);
    else if (page.type === 'area') queue.push(...page.links);
  }
  return places;
}

/** Reader-facing page text: provenance footnotes stripped, and child place schedules appended to city/area entries. */
export function readerText(page: WikiPage, library: ReadonlyMap<string, WikiPage>): string {
  const base = `# ${page.title} (${page.names.zh} / ${page.names.ja})\n${stripCitations(page.body)}`;
  if (page.type !== 'city' && page.type !== 'area') return base;
  const summaries = linkedPlaces(page, library).flatMap(place => {
    const facts = scheduleFacts(place);
    return facts.length ? [`- [[${place.id}]] (${place.title}): ${facts.join(' ')}`] : [];
  });
  return summaries.length ? `${base}\n\n## Linked sights: schedules and closures\n${summaries.join('\n')}` : base;
}
