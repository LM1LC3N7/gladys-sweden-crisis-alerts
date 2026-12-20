// -----------------------------------------------------------------------------
// The /data file: missing = empty, unreadable = NOT empty (never
// overwritten), torn = set aside. Errors are injected (no chmod: the tests
// may run as root).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { mkdtemp, mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStore, StoreUnreadable } from '../src/store.js';

async function dir(t) {
  const path = await mkdtemp(join(tmpdir(), 'sca-store-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

const failing = (code) => ({
  ...fs,
  readFile: async () => {
    throw Object.assign(new Error(code), { code });
  },
});

test('a missing file is empty; a saved one reads back, mode 0600', async (t) => {
  const store = new FileStore({ dir: await dir(t), name: 's.json' });
  assert.deepEqual(await store.load(), {});
  await store.save({ v: 1, announced: { a: { v: 'x', at: 1 } } });
  assert.deepEqual(await store.load(), { v: 1, announced: { a: { v: 'x', at: 1 } } });
  assert.equal((await stat(store.path)).mode & 0o777, 0o600);
});

test('EACCES, EIO and EISDIR are unreadable, never empty', async (t) => {
  const path = await dir(t);
  for (const code of ['EACCES', 'EIO']) {
    const store = new FileStore({ dir: path, name: 's.json', fs: failing(code) });
    await assert.rejects(store.load(), StoreUnreadable);
  }
  await mkdir(join(path, 'd.json'));
  await assert.rejects(new FileStore({ dir: path, name: 'd.json' }).load(), StoreUnreadable);
});

test('a file over 1 MB is unreadable and kept as is', async (t) => {
  const path = await dir(t);
  const big = `{"x":"${'a'.repeat(1024 * 1024)}"}`;
  await writeFile(join(path, 's.json'), big);
  await assert.rejects(new FileStore({ dir: path, name: 's.json' }).load(), StoreUnreadable);
  assert.equal((await readFile(join(path, 's.json'), 'utf8')).length, big.length);
});

test('a torn or foreign file is set aside as .bad, then empty', async (t) => {
  const path = await dir(t);
  for (const content of ['{"announced":', '[1,2]']) {
    await writeFile(join(path, 's.json'), content);
    assert.deepEqual(await new FileStore({ dir: path, name: 's.json' }).load(), {});
    assert.equal(await readFile(join(path, 's.json.bad'), 'utf8'), content);
  }
});

test('a torn file that cannot be set aside is unreadable', async (t) => {
  const path = await dir(t);
  await writeFile(join(path, 's.json'), '{');
  const store = new FileStore({
    dir: path,
    name: 's.json',
    fs: {
      ...fs,
      rename: async () => {
        throw Object.assign(new Error('EROFS'), { code: 'EROFS' });
      },
    },
  });
  await assert.rejects(store.load(), StoreUnreadable);
});

test('saves land in order, the last one last', async (t) => {
  const store = new FileStore({ dir: await dir(t), name: 's.json' });
  await Promise.all([1, 2, 3].map((n) => store.save({ n })));
  assert.deepEqual(await store.load(), { n: 3 });
});
