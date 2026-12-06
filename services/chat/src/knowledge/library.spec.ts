import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadLibrary } from './library.js';
import { check } from './check.js';
import { readerText } from './page.js';

it('indexes valid files by path and reports skipped pages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wiki-'));
  try {
    writeFileSync(join(dir, 'bad.md'), 'no header');
    writeFileSync(join(dir, 'good.md'), '---\ntitle: Guide\nnames: {zh: 指南, ja: 案内}\ntype: topic\nupdated: 2026-11-21\n---\nBody');
    const errors: string[] = [];
    const pages = loadLibrary(dir, error => errors.push(error));
    expect([...pages.keys()]).toEqual(['good']);
    expect(pages.get('good')?.rendered).toContain('Body');
    expect(errors).toEqual([expect.stringContaining('bad.md')]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

it('checks the shipped library', () => {
  const errors: string[] = [];
  const pages = loadLibrary(undefined, error => errors.push(error));
  expect(errors).toEqual([]);
  expect([...pages.values()].filter(page => page.type === 'city').map(page => page.id)).toEqual(['kyoto', 'nara', 'osaka', 'tokyo']);
  expect(check([...pages.values()], '2026-12-03').failures).toEqual([]);
});

it('surfaces same-city sight schedules on city and area entries without leaking cross-city day trips or citation URLs', () => {
  const pages = loadLibrary();
  const osaka = readerText(pages.get('osaka')!, pages);
  expect(osaka).not.toContain('[[kyoto/');
  expect(osaka).not.toContain('https://');
  const castleArea = readerText(pages.get('osaka/osaka-castle-area')!, pages);
  expect(castleArea).toContain('[[osaka/osaka-castle-main-tower]] (Osaka Castle Main Tower): Opening hours: Jan–Dec 09:00–18:00');
  expect(castleArea).not.toContain('https://');
  const higashiyama = readerText(pages.get('kyoto/higashiyama')!, pages);
  expect(higashiyama).toContain('[[kyoto/kiyomizu-dera]] (Kiyomizu-dera): 2026 hours:');
  expect(higashiyama).not.toContain('Rail access:');
});
