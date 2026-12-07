import { nameKey, pageNames, type WikiPage } from './page.js';

/** A page's photo, as a path under clients/chat-web/public. */
export const imageFile = (pageId: string) => `places/${pageId}.webp`;

function lookupByName(pages: Iterable<WikiPage>, include: (page: WikiPage) => boolean): (name: string) => string | null {
  const byName = new Map<string, string>();
  for (const page of pages) {
    if (!page.image || !include(page)) continue;
    for (const name of pageNames(page)) byName.set(nameKey(name), `/${imageFile(page.id)}`);
  }
  return (name) => byName.get(nameKey(name)) ?? null;
}

export function stopImageLookup(pages: Iterable<WikiPage>): (name: string) => string | null {
  return lookupByName(pages, (page) => page.type !== 'city');
}

export function coverImageLookup(pages: Iterable<WikiPage>): (name: string) => string | null {
  return lookupByName(pages, (page) => page.type === 'city');
}
