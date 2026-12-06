import { expect, it } from 'vitest';
import { coverImageLookup, stopImageLookup } from './images.js';
import { parsePage } from './page.js';

const placePage = (id: string, image: string) => parsePage(id, `---
title: Tofuku-ji
names: {zh: 东福寺, ja: 東福寺}
aliases: [Tsutenkyo]
type: place
updated: 2026-11-21
${image}---
Body`);

const cityPage = (id: string, title: string, zh: string, ja: string, image: string) => parsePage(id, `---
title: ${title}
names: {zh: ${zh}, ja: ${ja}}
type: city
updated: 2026-12-05
${image}---
Body`);

it('finds a page photo by any of its names, however they are spelled, and excludes city pages', () => {
  const pages = [
    placePage('kyoto/tofuku-ji', 'image: {source: "https://example.org/photo", credit: "A. Author, CC BY 4.0"}\n'),
    cityPage('tokyo', 'Tokyo', '东京', '東京', 'image: {credit: "Project owner"}\n'),
  ];
  const find = stopImageLookup(pages);
  expect(['东福寺', '東福寺', 'tofukuji', 'TSUTENKYO', 'Tofuku-ji '].map(find)).toEqual(Array(5).fill('/places/kyoto/tofuku-ji.webp'));
  expect(find('东福寺站')).toBeNull();
  expect(['Tokyo', '东京', '東京'].map(find)).toEqual([null, null, null]);
});

it('finds nothing for a page without a photo', () => {
  expect(stopImageLookup([placePage('kyoto/tofuku-ji', '')])('东福寺')).toBeNull();
  expect(coverImageLookup([cityPage('tokyo', 'Tokyo', '东京', '東京', '')])('Tokyo')).toBeNull();
});

it('finds a city cover photo by English, Chinese, or Japanese name and ignores non-city pages', () => {
  const pages = [
    placePage('kyoto/tofuku-ji', 'image: {source: "https://example.org/photo", credit: "A. Author, CC BY 4.0"}\n'),
    cityPage('tokyo', 'Tokyo', '东京', '東京', 'image: {credit: "Project owner"}\n'),
  ];
  const find = coverImageLookup(pages);
  expect(['Tokyo', 'tokyo ', '东京', '東京'].map(find)).toEqual(Array(4).fill('/places/tokyo.webp'));
  expect(find('东福寺')).toBeNull();
  expect(find('Tofuku-ji')).toBeNull();
});
