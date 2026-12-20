// -----------------------------------------------------------------------------
// The network edge: bounded size and time, errors read for what they are.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError, getJsonArray, getText, retryAfterMs, serverDate } from '../src/http.js';
import { json } from './helpers/app.js';

const fetchOf = (response) => async () => response;

test('a JSON list is read; the Date header is kept', async () => {
  const date = 'Sun, 20 Dec 2026 09:00:00 GMT';
  const { data, date: at } = await getJsonArray(
    fetchOf(json([{ a: 1 }], 200, { date })),
    'https://x/v3/vmas',
  );
  assert.deepEqual(data, [{ a: 1 }]);
  assert.equal(at, Date.parse(date));
});

test('an HTML page, an object, an empty body or bad UTF-8 is an error, never an empty list', async () => {
  for (const body of ['<html></html>', '{"items":[]}', '', 'null']) {
    await assert.rejects(
      getJsonArray(fetchOf(json(body)), 'https://x/'),
      (err) => err.code === 'parse',
    );
  }
  const bad = new Response(new Uint8Array([0x5b, 0xff, 0x5d]), { status: 200 });
  await assert.rejects(getJsonArray(fetchOf(bad), 'https://x/'), (err) => err.code === 'parse');
});

test('a status error carries its status and Retry-After; its body is not read', async () => {
  let pulled = 0;
  const body = new ReadableStream({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(1024));
    },
  });
  const response = new Response(body, { status: 429, headers: { 'retry-after': '120' } });
  await assert.rejects(getText(fetchOf(response), 'https://x/'), (err) => {
    assert.ok(err instanceof HttpError);
    assert.equal(err.status, 429);
    assert.equal(err.retryAfter, 120_000);
    return true;
  });
  assert.ok(pulled <= 2);
});

test('an answer too large is cut while it arrives (with or without Content-Length)', async () => {
  // 2 MB in all (bounded, so a broken bound fails the test instead of eating
  // the memory), read with a bound of 256 kB.
  let sent = 0;
  const endless = new ReadableStream({
    pull(controller) {
      if (sent >= 2 * 1024 * 1024) {
        controller.close();
        return;
      }
      sent += 64 * 1024;
      controller.enqueue(new Uint8Array(64 * 1024).fill(0x20));
    },
  });
  await assert.rejects(
    getText(fetchOf(new Response(endless, { status: 200 })), 'https://x/', {
      maxBytes: 256 * 1024,
    }),
    (err) => err.code === 'too_large',
  );
  assert.ok(sent <= 512 * 1024, String(sent));
  const announced = new Response('[]', { status: 200, headers: { 'content-length': '99999999' } });
  await assert.rejects(
    getText(fetchOf(announced), 'https://x/'),
    (err) => err.code === 'too_large',
  );
});

test('a server that never answers, or stops in the middle, is cut by the deadline', async () => {
  const silent = (url, init) =>
    new Promise((resolve, reject) =>
      init.signal.addEventListener('abort', () => reject(new Error('aborted'))),
    );
  await assert.rejects(
    getText(silent, 'https://x/', { timeoutMs: 50 }),
    (err) => err.code === 'timeout',
  );
  const stalled = (url, init) => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('['));
        init.signal.addEventListener('abort', () => controller.error(new Error('aborted')));
      },
    });
    return Promise.resolve(new Response(body, { status: 200 }));
  };
  await assert.rejects(
    getText(stalled, 'https://x/', { timeoutMs: 50 }),
    (err) => err.code === 'timeout',
  );
});

test('a network error is short and safe; the stop signal cuts the request', async () => {
  const failing = async () => {
    throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  };
  await assert.rejects(
    getText(failing, 'https://x/'),
    (err) => err.message === 'network error (ECONNREFUSED)',
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    getText(fetchOf(json([])), 'https://x/', { signal: controller.signal }),
    (err) => err.code === 'stopped',
  );
});

test('Retry-After and Date are read strictly', () => {
  assert.equal(retryAfterMs('30', 0), 30_000);
  assert.equal(
    retryAfterMs('Sun, 20 Dec 2026 09:01:00 GMT', Date.parse('2026-12-20T09:00:00Z')),
    60_000,
  );
  assert.equal(retryAfterMs('soon', 0), undefined);
  assert.equal(retryAfterMs(undefined, 0), undefined);
  assert.equal(serverDate('nonsense'), undefined);
  assert.equal(serverDate(undefined), undefined);
});

test('bad UTF-8 inside a JSON string is an error, never replaced', async () => {
  const bytes = new Uint8Array([0x5b, 0x22, 0xff, 0x22, 0x5d]); // ["\xff"]
  const bad = new Response(bytes, { status: 200 });
  await assert.rejects(
    getJsonArray(fetchOf(bad), 'https://x/'),
    (err) => err.code === 'parse' && /UTF-8/.test(err.message),
  );
});
