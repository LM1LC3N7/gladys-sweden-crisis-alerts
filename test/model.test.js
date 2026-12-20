// -----------------------------------------------------------------------------
// Answers -> items, and the county logic: strict, bounded, never guessed.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from '../src/config.js';
import { COUNTIES, COUNTY_CODES, countiesOf, countyOfName, isNational } from '../src/counties.js';
import {
  byNewest,
  clean,
  cut,
  digest,
  idOf,
  instant,
  itemOf,
  itemsOf,
  link,
} from '../src/model.js';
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
  // '../x' is an identifier outside the safe pattern: a derived one, kept.
  assert.deepEqual(
    items.map((i) => i.id),
    [`x-${digest('../x')}`, 'OK'],
  );
  assert.equal(dropped, 5);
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

test('identifiers outside the safe pattern get a stable derived one (CAP identifiers)', () => {
  for (const raw of ['SE-SOS,2026-12-20,0001', 'a/b c', '2.49.0.1.752/1']) {
    const id = idOf(raw);
    assert.match(id, /^x-[0-9a-f]{16}$/);
    assert.equal(idOf(raw), id, 'stable');
    assert.equal(itemOf(vma(raw), 'vma').id, id);
  }
  assert.notEqual(idOf('a/b c'), idOf('a/b d'));
  assert.equal(idOf('V1'), 'V1');
  assert.equal(idOf(1316), '1316');
  for (const none of [undefined, null, '', '  ', 1.5, {}, 'x'.repeat(1001)]) {
    assert.equal(idOf(none), undefined, String(none));
  }
});

test('a VMA with its body only is kept, headed by its body; no text at all is unusable', () => {
  const raw = vma('B1', { headline: '', pushMessage: '', preamble: '', bodyText: 'Gå inomhus.' });
  assert.equal(itemOf(raw, 'vma').headline, 'Gå inomhus.');
  const empty = vma('B2', { headline: '', pushMessage: '', preamble: '', bodyText: '' });
  assert.equal(itemOf(empty, 'vma'), undefined);
});

test('dates without offset are Stockholm time (winter and summer); changedDate first', () => {
  assert.equal(instant('2026-12-20T10:00:00'), Date.parse('2026-12-20T09:00:00Z'));
  assert.equal(instant('2026-07-01T10:00'), Date.parse('2026-07-01T08:00:00Z'));
  assert.equal(instant('2026-12-20T10:00:00.5'), Date.parse('2026-12-20T09:00:00.500Z'));
  assert.equal(instant('2026-13-40T10:00:00'), null);
  const at = '2026-12-20T08:30:00Z';
  const item = itemOf(vma('C1', { updated: '2026-12-19T08:00:00Z', changedDate: at }), 'vma');
  assert.equal(item.updated, Date.parse(at));
  assert.equal(item.updatedText, at);
  const none = itemOf(vma('C2', { updated: null, published: null }), 'vma');
  assert.equal(none.updated, null);
});

test('dates without offset around the clock changes: the offset of the instant found', () => {
  // Spring forward, 2027-03-28 at 01:00Z: 02:30 does not exist, 03:30 is summer time.
  assert.equal(instant('2027-03-28T01:59:00'), Date.parse('2027-03-28T00:59:00Z'));
  assert.equal(instant('2027-03-28T02:30:00'), Date.parse('2027-03-28T01:30:00Z'));
  assert.equal(instant('2027-03-28T03:30:00'), Date.parse('2027-03-28T01:30:00Z'));
  assert.equal(instant('2027-03-28T04:30:00'), Date.parse('2027-03-28T02:30:00Z'));
  // Fall back, 2026-10-25 at 01:00Z: 02:30 happens twice, 03:30 is winter time.
  assert.equal(instant('2026-10-25T01:30:00'), Date.parse('2026-10-24T23:30:00Z'));
  assert.equal(instant('2026-10-25T02:30:00'), Date.parse('2026-10-25T01:30:00Z'));
  assert.equal(instant('2026-10-25T03:30:00'), Date.parse('2026-10-25T02:30:00Z'));
});

test('the digest of an item follows its texts, not its update time', () => {
  const a = itemOf(vma('P1'), 'vma');
  const later = itemOf(vma('P1', { minutesAgo: 1 }), 'vma');
  const changed = itemOf(vma('P1', { bodyText: 'Ny text.' }), 'vma');
  const moved = itemOf(vma('P1', { county: 'Skåne län' }), 'vma');
  assert.equal(later.print, a.print);
  assert.notEqual(changed.print, a.print);
  assert.notEqual(moved.print, a.print);
});
