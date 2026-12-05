import { normalizeArgs } from './replay.js';

// Aliases must return the same hotels live. The provider answers "大阪 日本" and "大阪市 日本" with Shanghai hotels or none,
// but "大阪" with Osaka ones, so those two stay exact keys and a retry with "大阪" replays the Osaka snapshot.
const PLACES: Record<string, string[]> = {
  tokyo: ['Tokyo', 'Tokyo Japan', '东京', '东京 日本', '東京', '東京 日本'],
  osaka: ['Osaka', 'Osaka Japan', 'Osaka 大阪 日本', '大阪'],
  kyoto: ['Kyoto', 'Kyoto Japan', '京都', '京都 日本'],
  hakone: ['Hakone', 'Hakone Japan', '箱根', '箱根 日本'],
  kamakura: ['Kamakura', 'Kamakura Japan', '镰仓', '镰仓 日本', '鎌倉', '鎌倉 日本'],
  nagoya: ['Nagoya', 'Nagoya Japan', '名古屋', '名古屋 日本'],
  kobe: ['Kobe', 'Kobe Japan', '神户', '神户 日本', '神戸', '神戸 日本'],
  nara: ['Nara', 'Nara Japan', '奈良', '奈良 日本'],
  'kyoto-station': ['Kyoto Station', 'Kyoto Station Kyoto', 'Kyoto Station Kyoto Japan', '京都站', '京都站 京都', '京都駅 京都'],
  'ueno-station': ['Ueno Station', 'Ueno Station Tokyo', 'Ueno Station Tokyo Japan', '上野站', '上野站 东京', '上野站 東京', '上野駅 東京'],
  namba: ['Namba', 'Namba Osaka', 'Namba Osaka Japan', '难波', '难波 大阪', '难波 大阪 日本', '大阪 难波 日本', '難波 大阪 日本'],
  'osaka-castle': ['Osaka Castle Osaka', 'Osaka Castle Osaka Japan', '大阪城 大阪'],
};
const aliases = new Map(Object.entries(PLACES).flatMap(([place, names]) => names.map((name) => [aliasKey(name), place] as const)));

/** Only used within one L3 scenario's cassette; all structured constraints remain part of the key. */
export function itineraryReplayKey(tool: string, args: Record<string, unknown>): unknown {
  if (!tool.endsWith('searchHotels')) return normalizeArgs(args);
  const values = Object.entries(args).filter(([key]) => key !== 'originQuery').map(([key, value]) => [
    key, key === 'place' && typeof value === 'string' ? aliases.get(aliasKey(value)) ?? value : value,
  ]);
  return normalizeArgs(Object.fromEntries(values));
}

function aliasKey(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}
