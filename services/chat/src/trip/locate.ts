import { nameKey, pageNames, type WikiPage } from '../knowledge/index.js';
import type { Place } from './commands.js';

const STANDARD_JAPAN_NAMES = [
  'japan', '日本',
  'kanto', '关东', '關東',
  'kansai', '关西', '關西',
  'hokkaido', '北海道',
  'sapporo', '札幌',
  'okinawa', '冲绳', '沖繩',
  'fukuoka', '福冈', '福岡',
  'hakone', '箱根',
  'kamakura', '镰仓', '鎌倉',
  'kobe', '神户', '神戶',
  'nagoya', '名古屋',
  'hiroshima', '广岛', '廣島',
  'kanazawa', '金泽', '金澤',
  'takayama', '高山',
  'nikko', '日光',
  'yokohama', '横滨', '橫濱',
  'kawaguchiko', '河口湖',
  'mount fuji', '富士山',
] as const;

const DESTINATION_SEP = /(?:\s*(?:->|→|[、,，/／·+&])\s*|\s+and\s+)/i;

export function knownJapanSet(pages: Iterable<WikiPage>): ReadonlySet<string> {
  const keys = new Set<string>(STANDARD_JAPAN_NAMES.map(nameKey));
  for (const page of pages) {
    for (const name of pageNames(page)) {
      const key = nameKey(name);
      if (key) keys.add(key);
    }
  }
  return keys;
}

export function matchKnownJapanPlace(destination: string, known: ReadonlySet<string>): Place | null {
  const trimmed = destination.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(DESTINATION_SEP);
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (!part || !known.has(nameKey(part))) return null;
  }
  return { japan: trimmed, outside: [] };
}

export function knownJapanPlace(destination: string, pages: Iterable<WikiPage>): Place | null {
  return matchKnownJapanPlace(destination, knownJapanSet(pages));
}
