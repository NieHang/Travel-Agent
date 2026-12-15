import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { loadLibrary, type WikiPage } from '../src/knowledge/index.js';

const execFileAsync = promisify(execFile);

const SourceEntrySchema = z.object({
  url: z.string().url(),
  fetchedOn: z.string().date().nullable(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  pages: z.array(z.string()),
});
type SourceEntry = z.infer<typeof SourceEntrySchema>;

const FOOTNOTE_RE = /^\[\^([\w-]+)\]: (https:\/\/[^\s<>]+) · checked (\d{4}-\d{2}-\d{2}) · "(.{1,300})"$/u;

const HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  copy: '©', reg: '®', trade: '™', yen: '¥', euro: '€', pound: '£',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', times: '×',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  rarr: '→', larr: '←', bull: '•', deg: '°',
};

type QuoteRef = { pageId: string; label: string; checked: string; quote: string };

type FetchResult =
  | { status: 'unchanged'; url: string; pages: string[]; sha256: string; length: number }
  | { status: 'changed-ok'; url: string; pages: string[]; oldSha256: string | null; sha256: string; length: number; oldLength: number }
  | { status: 'changed-broken'; url: string; pages: string[]; oldSha256: string | null; sha256: string; length: number; broken: QuoteRef[] }
  | { status: 'pdf'; url: string; pages: string[]; contentType: string }
  | { status: 'error'; url: string; pages: string[]; reason: string };

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => HTML_ENTITIES[name.toLowerCase()] ?? full);
}

function htmlToPlainText(html: string): string {
  const withoutBlocks = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutBlocks).replace(/\s+/g, ' ').trim();
}

function detectCharset(contentType: string, headBytes: Uint8Array): string {
  const headerMatch = /charset=([^;\s]+)/i.exec(contentType);
  if (headerMatch) return headerMatch[1].replace(/^["']|["']$/g, '').toLowerCase();
  const ascii = new TextDecoder('latin1').decode(headBytes.subarray(0, 4096));
  const metaMatch = /<meta[^>]+charset=["']?([a-zA-Z0-9_-]+)/i.exec(ascii);
  if (metaMatch) return metaMatch[1].toLowerCase();
  return 'utf-8';
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
  const charset = detectCharset(contentType, bytes);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function collectQuotesByUrl(pages: ReadonlyMap<string, WikiPage>): Map<string, QuoteRef[]> {
  const map = new Map<string, QuoteRef[]>();
  for (const page of pages.values()) {
    for (const rawLine of page.body.split(/\r?\n/)) {
      const match = FOOTNOTE_RE.exec(rawLine.trim());
      if (!match) continue;
      const [, label, url, checked, quote] = match;
      const list = map.get(url) ?? [];
      list.push({ pageId: page.id, label, checked, quote });
      map.set(url, list);
    }
  }
  return map;
}

function parseArgs(argv: string[]) {
  const getValue = (flag: string): string | null => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : null;
  };
  return {
    city: getValue('--city'),
    report: getValue('--report'),
    writeCache: argv.includes('--write-cache'),
    updateManifest: argv.includes('--update-manifest'),
    concurrency: Number(getValue('--concurrency') ?? '8') || 8,
  };
}

async function fetchRawBytes(url: string): Promise<{ bytes: Uint8Array; contentType: string } | { error: string }> {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
  };
  try {
    const response = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return { error: `HTTP ${response.status}` };
    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') ?? '',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Some Japanese temple servers omit an intermediate TLS certificate; Windows curl uses Schannel with AIA chasing.
    if (process.platform === 'win32' && /unable to verify the first certificate/i.test(message)) {
      try {
        const { stdout } = await execFileAsync(
          'curl.exe',
          ['-fsSL', '--max-time', '20', '-A', headers['User-Agent'], '-H', `Accept-Language: ${headers['Accept-Language']}`, url],
          { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 },
        );
        return { bytes: new Uint8Array(stdout), contentType: 'text/html' };
      } catch (curlErr) {
        return { error: curlErr instanceof Error ? curlErr.message : String(curlErr) };
      }
    }
    return { error: message };
  }
}

async function fetchEntry(
  entry: SourceEntry,
  quotes: QuoteRef[],
  rawDir: string,
  writeCache: boolean,
): Promise<FetchResult> {
  if (/\.pdf(?:$|\?)/i.test(entry.url)) {
    return { status: 'pdf', url: entry.url, pages: entry.pages, contentType: 'application/pdf' };
  }
  const fetched = await fetchRawBytes(entry.url);
  if ('error' in fetched) {
    return { status: 'error', url: entry.url, pages: entry.pages, reason: fetched.error };
  }
  const { bytes, contentType } = fetched;
  if (contentType.toLowerCase().includes('application/pdf')) {
    return { status: 'pdf', url: entry.url, pages: entry.pages, contentType };
  }
  const text = htmlToPlainText(decodeBody(bytes, contentType));
  if (!text) {
    return { status: 'error', url: entry.url, pages: entry.pages, reason: 'empty body' };
  }
  const sha256 = createHash('sha256').update(text, 'utf8').digest('hex');
  if (writeCache) {
    const target = `${rawDir}/${sha256}`;
    if (!existsSync(target)) writeFileSync(target, text, 'utf8');
  }
  if (sha256 === entry.sha256) {
    return { status: 'unchanged', url: entry.url, pages: entry.pages, sha256, length: text.length };
  }
  const broken = quotes.filter(q => !text.includes(q.quote));
  if (broken.length > 0) {
    return { status: 'changed-broken', url: entry.url, pages: entry.pages, oldSha256: entry.sha256, sha256, length: text.length, broken };
  }
  const oldPath = entry.sha256 ? `${rawDir}/${entry.sha256}` : null;
  const oldLength = oldPath && existsSync(oldPath) ? readFileSync(oldPath, 'utf8').length : 0;
  return { status: 'changed-ok', url: entry.url, pages: entry.pages, oldSha256: entry.sha256, sha256, length: text.length, oldLength };
}

async function runPool<T, R>(items: readonly T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = Array.from<R>({ length: items.length });
  let cursor = 0;
  const runNext = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runNext));
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const sourcesPath = fileURLToPath(new URL('../knowledge/sources.json', import.meta.url));
  const rawDir = fileURLToPath(new URL('../knowledge/raw', import.meta.url));
  if (args.writeCache && !existsSync(rawDir)) mkdirSync(rawDir, { recursive: true });

  const manifest = z.array(SourceEntrySchema).parse(JSON.parse(readFileSync(sourcesPath, 'utf8')));
  const pages = loadLibrary();
  const quotesByUrl = collectQuotesByUrl(pages);
  const targets = args.city
    ? manifest.filter(entry => entry.pages.some(p => p === args.city || p.startsWith(`${args.city}/`)))
    : manifest;

  const today = new Date().toISOString().slice(0, 10);
  const results = await runPool(targets, args.concurrency, entry =>
    fetchEntry(entry, quotesByUrl.get(entry.url) ?? [], rawDir, args.writeCache),
  );

  const counts = { unchanged: 0, 'changed-ok': 0, 'changed-broken': 0, pdf: 0, error: 0 };
  const resultByUrl = new Map<string, FetchResult>();
  for (const r of results) {
    counts[r.status]++;
    resultByUrl.set(r.url, r);
  }

  if (args.updateManifest) {
    const updated = manifest.map(entry => {
      const r = resultByUrl.get(entry.url);
      if (!r) return entry;
      if (r.status === 'unchanged' || r.status === 'changed-ok') {
        return { ...entry, fetchedOn: today, sha256: r.sha256 };
      }
      return entry;
    });
    writeFileSync(sourcesPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
  }

  if (args.report) {
    writeFileSync(args.report, `${JSON.stringify({ checkedOn: today, counts, results }, null, 2)}\n`, 'utf8');
  }

  console.log(
    `Fetched ${results.length} sources: ${counts.unchanged} unchanged, ${counts['changed-ok']} changed (quotes ok), ${counts['changed-broken']} changed (quotes broken), ${counts.pdf} pdf, ${counts.error} error`,
  );
  for (const r of results) {
    if (r.status === 'changed-broken') {
      console.log(`BROKEN [${r.pages.join(', ')}] ${r.url} (${r.broken.length} quotes missing)`);
    } else if (r.status === 'error') {
      console.log(`ERROR  [${r.pages.join(', ')}] ${r.url} -> ${r.reason}`);
    } else if (r.status === 'pdf') {
      console.log(`PDF    [${r.pages.join(', ')}] ${r.url}`);
    }
  }
}

await main();
