// -----------------------------------------------------------------------------
// Answers -> items, and the county logic: strict, bounded, never guessed.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../src/config.js';
import { COUNTIES, COUNTY_CODES, countiesOf, countyOfName, isNational } from '../src/counties.js';
import { byNewest, clean, cut, instant, itemOf, itemsOf, link } from '../src/model.js';
import { newsItem, vma } from './helpers/app.js';

test('a VMA and a news item are read with every field', () => {
  const v = itemOf(vma('V1'), 'vma');
  assert.equal(v.id, 'V1');
  assert.equal(v.headline, 'Rubrik V1');
  assert.equal(v.cancelled, false);
  assert.equal(v.test, false);
  assert.equal(v.web, 'https://www.krisinformation.se/vma/V1');
  assert.deepEqual(v.areas, [{ type: 'County', description: 'Stockholms län' }]);
  assert.equal(itemOf(vma('V2', { event: 'Cancel' }), 'vma').cancelled, true);
  assert.equal(itemOf(vma('V3', { isTest: true }), 'vma').test, true);
  const n = itemOf(newsItem('1315'), 'news');
  assert.equal(n.id, '1315');
  assert.equal(n.cancelled, false);
});

test('unusable entries are dropped and counted, never invented', () => {
  const { items, dropped } = itemsOf(
    [
      null,
      5,
      [],
      { headline: 'x' },
      { identifier: '../x', headline: 'x' },
      { identifier: 'A' },
      vma('OK'),
    ],
    'vma',
  );
  assert.deepEqual(
    items.map((i) => i.id),
    ['OK'],
  );
  assert.equal(dropped, 6);
});

test('one item per identifier, the latest; at most 200 read', () => {
  const { items } = itemsOf(
    [vma('A', { minutesAgo: 10 }), vma('A', { minutesAgo: 1, headline: 'new' })],
    'vma',
  );
  assert.deepEqual(
    items.map((i) => i.headline),
    ['new'],
  );
  const many = Array.from({ length: 300 }, (_, i) => vma(`V${i}`));
  const read = itemsOf(many, 'vma');
  assert.equal(read.items.length, 200);
  assert.equal(read.dropped, 100);
});

test('texts are cleaned and bounded; links https only; dates strict', () => {
  const nul = String.fromCharCode(0);
  const bell = String.fromCharCode(7);
  assert.equal(clean(`a${nul}b${bell}c\r\n\r\n\r\n\r\nd`), 'a b c\n\nd');
  assert.equal(clean(42), '');
  assert.equal(cut('abcdef', 4), 'abc…');
  assert.equal([...cut('😀'.repeat(10), 5)].length, 5);
  assert.equal(link('http://x.se/'), null);
  assert.equal(link('https://user:pw@x.se/'), null);
  assert.equal(link('javascript:alert(1)'), null);
  assert.equal(link('https://www.krisinformation.se/a'), 'https://www.krisinformation.se/a');
  assert.equal(instant('2026-12-12T14:47:50+01:00'), Date.parse('2026-12-12T13:47:50Z'));
  assert.equal(instant('2026-12-12'), null);
  assert.equal(instant('yesterday'), null);
  assert.equal(instant(''), null);
});

test('newest first, unknown dates last', () => {
  const a = itemOf(vma('A', { minutesAgo: 10 }), 'vma');
  const b = itemOf(vma('B', { minutesAgo: 1 }), 'vma');
  const c = itemOf(vma('C', { updated: 'x', published: 'y' }), 'vma');
  assert.deepEqual(
    [a, c, b].sort(byNewest).map((i) => i.id),
    ['B', 'A', 'C'],
  );
});

test('the 21 counties, matched by their exact name; national areas', () => {
  assert.equal(COUNTY_CODES.length, 21);
  assert.equal(COUNTY_CODES[0], '01');
  assert.equal(countyOfName(' stockholms LÄN '), '01');
  assert.equal(countyOfName('Stockholm'), undefined);
  assert.deepEqual(
    [
      ...countiesOf([
        { type: 'County', description: 'Skåne län' },
        { type: 'Municipality', description: 'Uppsala län' },
      ]),
    ],
    ['12'],
  );
  assert.equal(isNational([{ type: 'Country', description: 'Sverige' }]), true);
  assert.equal(isNational([{ type: 'County', description: 'Skåne län' }]), false);
  for (const name of Object.values(COUNTIES)) assert.match(name, / län$/);
});

test('config: counties checked, bounded to 5, intervals within their bounds', () => {
  const config = normalizeConfig({
    counties: ['01', '1', '99', '12', '13', '14', '17', '18'],
    vma_interval: 0,
    news_interval: 'x',
  });
  assert.deepEqual(config.counties, ['01', '12', '13', '14', '17']);
  assert.equal(config.droppedCounties, 1);
  assert.equal(config.vmaInterval, 60_000);
  assert.equal(config.newsInterval, 600_000);
  assert.deepEqual(normalizeConfig({ counties: '["03"]' }).counties, ['03']);
  assert.deepEqual(normalizeConfig({ counties: '03, 04' }).counties, ['03', '04']);
  assert.equal(normalizeConfig({ include_national: 'false' }).includeNational, false);
  assert.equal(normalizeConfig({ language: 'de' }).language, 'en');
});
