import { CLASSIFY_PROMPT, HOTEL_PLACE_RULE, systemPrompt, wikiEntries } from './prompts.js';
import { loadLibrary } from '../knowledge/index.js';

const cities = [...loadLibrary().values()].filter((page) => page.type === 'city');

describe('unified prompts contract', () => {
  it('stays within prompt budget, contains no CRLF, and orders route planning before hotel search', () => {
    const entries = wikiEntries(cities, { text: null, state: { requirements: { destination: 'Tokyo and Osaka' } } });
    const prompt = systemPrompt('itinerary', 'en', '2026-12-01', entries);
    expect(prompt.length).toBeLessThanOrEqual(11_000);
    expect(prompt).not.toContain('\r');
    expect(prompt.indexOf('read the listed city wiki entry pages with read_wiki first'))
      .toBeLessThan(prompt.indexOf('After the route and overnight cities are decided'));
    expect(prompt).toContain(HOTEL_PLACE_RULE);
    expect(systemPrompt('answer', 'en', '2026-12-01', entries)).not.toContain('Planning rules:');
    expect(systemPrompt('revise', 'en', '2026-12-01', entries)).toContain('Planning rules:');
  });

  it('removes rigid minimum-night bans, non-existent check-out arguments, and duplicate facts rules', () => {
    const prompt = systemPrompt('itinerary', 'zh', '2026-12-01', '- tokyo: Tokyo');
    for (const removed of [
      'at least 2 nights',
      'Never plan a 1-night stop',
      'use at most 2 bases',
      'check-out = returnDate',
      'search accommodation first',
      'Other cities, for day trips only',
    ]) expect(prompt).not.toContain(removed);
    expect(prompt.split('Never invent prices').length - 1).toBe(1);
    for (const heading of ['总览', '出发前要办', 'Overview', 'Before you go']) expect(prompt).toContain(heading);
    expect(prompt.split('\n').find((line) => line.startsWith('**Overview**:')))
      .toBe('**Overview**: light · standard · standard · tiring · standard · light');
  });

  it('routes overnight city and night-split changes to full plan regeneration in classify', () => {
    expect(CLASSIFY_PROMPT).toContain('Changing which cities the traveler sleeps in or how many nights each');
    expect(CLASSIFY_PROMPT).toContain('is intent "plan" with the new');
  });
});
