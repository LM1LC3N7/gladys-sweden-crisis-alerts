// -----------------------------------------------------------------------------
// The manifest is the contract with Gladys and the store: these tests tie it
// to the code (config, action, scene triggers and action, devices), so a key
// renamed on one side only fails here. No version is pinned: only its shape
// and its agreement across files. When the Gladys clone is on the machine,
// the core's own manifest validation runs on it too.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  ACTIONS,
  SCENE_ACTIONS,
  SCENE_TRIGGERS,
  END_REASONS,
  VMA_KINDS,
} from '../src/constants.js';
import { DEFAULTS, normalizeConfig } from '../src/config.js';
import { COUNTIES, COUNTY_CODES } from '../src/counties.js';
import { buildDevice } from '../src/devices.js';
import { FEATURE_NAMES, TEXTS, WORDS } from '../src/i18n.js';
import { DEVICE, HOUR, MINUTE, eventsOf, makeApp, newsItem, vma } from './helpers/app.js';

const CORE = '/home/claude/code/Gladys/server';
const coreRequire = createRequire(import.meta.url);
const normalizeSupportedOptions = existsSync(`${CORE}/utils/normalizeSupportedOptions.js`)
  ? coreRequire(`${CORE}/utils/normalizeSupportedOptions.js`).normalizeSupportedOptions
  : undefined;

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const handlers = read('src/handlers.js');
const field = (key) => manifest.config_schema.find((f) => f.key === key);
const trigger = (key) => manifest.scene_triggers.find((t) => t.key === key);
// Trademarks that never name the integration nor a device (the source keeps them).
const BRANDS = /krisinformation|\bmsb\b|\bmcf\b|myndigheten/i;

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, entry] of node.entries()) yield* texts(entry, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

test('the store basics, the version agreeing everywhere, never pinned', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'device');
  assert.equal(manifest.gladys_version, '>=5.3.0', 'countries need 5.3.0');
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.name, 'gladys-sweden-crisis-alerts');
  assert.equal(lock.name, pkg.name);
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(
    manifest.docker_image,
    `ghcr.io/lm1lc3n7/gladys-sweden-crisis-alerts:${manifest.version}`,
  );
  assert.match(
    manifest.cover_image,
    /^https:\/\/raw\.githubusercontent\.com\/LM1LC3N7\/gladys-sweden-crisis-alerts\//,
  );
  assert.ok(manifest.name.length <= 30, manifest.name);
  assert.doesNotMatch(manifest.name, BRANDS);
  // Every label shown (buttons, links, options) is neutral: the trademark
  // stays in the mentions and the attribution (descriptions, docs, status).
  const labels = [];
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'label' || key === 'title') labels.push(JSON.stringify(value));
        walk(value);
      }
    }
  };
  walk(manifest);
  assert.ok(labels.length > 0);
  for (const label of labels) assert.doesNotMatch(label, BRANDS, label);
  assert.deepEqual(manifest.transports, ['cloud']);
  assert.deepEqual(manifest.categories, ['security', 'environment']);
  assert.equal(manifest.keywords, undefined);
  assert.deepEqual(manifest.countries, ['SE']);
  assert.equal(pkg.scripts.test, 'node --test --test-timeout=60000');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.deepEqual(Object.keys(pkg.dependencies), ['@gladysassistant/integration-sdk']);
  for (const lang of ['en', 'fr']) {
    const length = manifest.description[lang].length;
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
    const docs = read(`docs/${lang}.md`);
    assert.match(
      docs,
      /never been tested with a real Gladys|jamais été testée avec un vrai Gladys/i,
    );
    assert.match(docs, /Source: Krisinformation\.se|Source : Krisinformation\.se/);
  }
  // No version written in the code: read from package.json.
  for (const file of ['src/constants.js', 'src/app.js', 'src/http.js']) {
    assert.doesNotMatch(read(file), /\d+\.\d+\.\d+/, file);
  }
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /COPY LICENSE THIRD_PARTY_NOTICES\.md/);
});

test('the attribution and the trademark notice are everywhere they must be', () => {
  for (const file of ['README.md', 'docs/en.md', 'docs/fr.md', 'THIRD_PARTY_NOTICES.md']) {
    const content = read(file);
    assert.match(content, /Krisinformation\.se/, file);
    assert.match(content, /not affiliated|aucun lien|non affiliée/i, file);
  }
  assert.match(field('intro').description.en, /Source: Krisinformation\.se/);
  assert.match(TEXTS.ok.en, /Source: \{source\}/);
});

test('every text is in English and French; sections within their limits', () => {
  for (const [path, entry] of texts(manifest)) {
    for (const lang of ['en', 'fr']) assert.ok(entry[lang]?.trim(), `${path} needs ${lang}`);
  }
  for (const section of manifest.config_schema.filter((f) => f.type === 'section')) {
    for (const lang of ['en', 'fr']) assert.ok(section.description[lang].length <= 1000);
    assert.ok((section.links ?? []).every((l) => l.url.startsWith('https://')));
  }
});

test('no key starts with gladys_; no secret at all; nothing said encrypted', () => {
  for (const f of manifest.config_schema) {
    assert.doesNotMatch(f.key, /^gladys_/);
    assert.notEqual(f.type, 'secret');
  }
  for (const file of [
    'gladys-assistant-integration.json',
    'docs/en.md',
    'docs/fr.md',
    'README.md',
    'CHANGELOG.md',
    'TODO.md',
    'CLAUDE.md',
    'src/i18n.js',
  ]) {
    assert.doesNotMatch(read(file), /chiffré|chiffrement|encrypt|hachage/i, file);
  }
});

test('the config: the counties offered are those of the code, defaults agree', () => {
  const counties = field('counties');
  assert.equal(counties.type, 'multi_select');
  assert.equal(counties.required, true);
  assert.equal(counties.default, undefined);
  assert.deepEqual(
    counties.options.map((o) => o.value),
    COUNTY_CODES,
  );
  for (const o of counties.options) assert.ok(o.label.en.startsWith(COUNTIES[o.value]));
  assert.equal(field('include_national').default, DEFAULTS.include_national);
  assert.equal(field('language').default, DEFAULTS.language);
  assert.equal(field('vma_interval').default, DEFAULTS.vma_interval);
  assert.equal(field('news_interval').default, DEFAULTS.news_interval);
  const defaults = Object.fromEntries(
    manifest.config_schema.filter((f) => 'default' in f).map((f) => [f.key, f.default]),
  );
  assert.deepEqual(normalizeConfig(defaults), normalizeConfig({}));
});

test('the action, the scene action and the triggers are those the code handles; nothing commanded', () => {
  assert.deepEqual(
    manifest.actions.map((a) => a.key),
    Object.values(ACTIONS),
  );
  assert.ok(handlers.includes('onAction(ACTIONS.TEST'));
  assert.ok(handlers.includes('onSceneAction(SCENE_ACTIONS.GET'));
  assert.ok(!handlers.includes('onSetValue'));
  for (const a of [...manifest.actions, ...manifest.scene_actions]) {
    assert.ok(a.timeout_seconds >= 5 && a.timeout_seconds <= 120);
  }
  assert.deepEqual(
    manifest.scene_actions.map((a) => a.key),
    Object.values(SCENE_ACTIONS),
  );
  assert.deepEqual(
    manifest.scene_triggers.map((t) => t.key),
    Object.values(SCENE_TRIGGERS),
  );
  assert.deepEqual(
    trigger('vma_issued').fields[1].options.map((o) => o.value),
    Object.values(VMA_KINDS),
  );
  assert.deepEqual(
    trigger('vma_ended').fields[1].options.map((o) => o.value),
    Object.values(END_REASONS),
  );
  for (const t of manifest.scene_triggers) {
    assert.deepEqual(
      [t.fields[0].key, t.fields[0].source, t.fields[0].required],
      ['county', 'devices', true],
    );
  }
});

test('the events carry exactly the declared fields and variables, within the core limits', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  net.news['01'] = [newsItem('1316')];
  await clock.advance(10 * MINUTE);
  net.vmas['01'] = [vma('V1', { event: 'Cancel', minutesAgo: 0 })];
  await clock.advance(MINUTE);
  for (const key of Object.values(SCENE_TRIGGERS)) {
    const events = eventsOf(gladys, key);
    assert.ok(events.length > 0, key);
    const declared = trigger(key);
    const keys = new Set([...declared.fields, ...declared.variables].map((f) => f.key));
    for (const { data } of events) {
      assert.deepEqual(Object.keys(data).sort(), [...keys].sort(), key);
      assert.ok(Object.keys(data).length <= 30);
      for (const [k, v] of Object.entries(data)) {
        assert.ok(v === null || ['string', 'number', 'boolean'].includes(typeof v), `${key}.${k}`);
        if (typeof v === 'string') assert.ok(v.length <= 1000, `${key}.${k}`);
      }
      assert.equal(data.county, DEVICE('01'));
    }
  }
  const ack = await gladys.fake.sceneAction('get_crisis_info', { county: DEVICE('01') });
  const outputs = new Set(manifest.scene_actions[0].outputs.map((o) => o.key));
  for (const key of Object.keys(ack.data.outputs)) assert.ok(outputs.has(key), key);
  assert.ok(HOUR);
});

test('the core accepts the manifest (its own validation, when the clone is here)', (t) => {
  const path = `${CORE}/lib/external-integration/externalIntegration.validateManifest.js`;
  if (!existsSync(path)) {
    t.skip('no Gladys clone');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'sca-core-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifestPath = fileURLToPath(
    new URL('../gladys-assistant-integration.json', import.meta.url),
  );
  const script = `const { validateManifest } = require(${JSON.stringify(path)});
    validateManifest(require(${JSON.stringify(manifestPath)})); console.log('VALID');`;
  const out = execFileSync(process.execPath, ['-e', script], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.match(out, /VALID/);
});

test('the devices: read-only, no switch nor binary, names of 30 at most without trademark', () => {
  const gladys = createFakeGladys({ selector: 'sweden-crisis-alerts' });
  for (const code of COUNTY_CODES) {
    for (const language of ['en', 'fr', 'sv']) {
      const device = buildDevice(gladys, code, language);
      assert.ok(device.name.length <= 30, device.name);
      assert.doesNotMatch(device.name, BRANDS);
      for (const f of device.features) {
        assert.equal(f.read_only, true);
        assert.equal(f.has_feedback, false);
        assert.notEqual(f.category, 'switch');
        assert.ok(!/binary/.test(f.type));
        assert.ok(typeof f.min === 'number' && typeof f.max === 'number');
        assert.doesNotMatch(f.name, BRANDS);
        const options = f.supported_options ?? [];
        for (const o of options) {
          assert.equal(typeof o.label, 'string');
          assert.ok(o.label.trim() === o.label && o.label.length > 0);
        }
        if (normalizeSupportedOptions && options.length) {
          assert.deepEqual(normalizeSupportedOptions(options), options);
        }
      }
    }
  }
});

test('every runtime text exists in every language, same placeholders', () => {
  const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [key, entry] of Object.entries(TEXTS)) {
    assert.deepEqual(Object.keys(entry).sort(), ['en', 'fr'], key);
    assert.deepEqual(names(entry.fr), names(entry.en), key);
  }
  for (const [key, entry] of [...Object.entries(WORDS), ...Object.entries(FEATURE_NAMES)]) {
    assert.deepEqual(Object.keys(entry).sort(), ['en', 'fr', 'sv'], key);
    assert.deepEqual(names(entry.fr), names(entry.en), key);
    assert.deepEqual(names(entry.sv), names(entry.en), key);
  }
});
