import type { WikiPage } from './page.js';

export const pageNames = (page: WikiPage) => [page.title, page.names.zh, page.names.ja, ...page.aliases];

/** Names compare by letters and digits only, so "Tofuku-ji" and "tofukuji" are one name. */
export const nameKey = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
