// -----------------------------------------------------------------------------
// On a real clock (sped up): the VMAs read every minute and the news every
// 10 minutes, never faster (late is tolerated, early never). Run slowly enough
// that a stall of the process (GC, neighbour, shared runner) of a few hundred
// ms stays far inside the high bound. Cleanup in t.after: a failing test never leaves
// the app running.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { CrisisApp } from '../src/app.js';
import { registerHandlers } from '../src/handlers.js';
import { createMemoryStore } from '../src/store.js';
import { DEVICE, MINUTE, NOW, SELECTOR, createNet, quiet } from './helpers/app.js';
import { measurePeriod, realClock } from './helpers/realclock.js';

async function start(t, speed) {
  const clock = realClock({ speed, start: NOW });
  const net = createNet();
  const gladys = createFakeGladys({
    selector: SELECTOR,
    config: { counties: ['01'] },
    devices: [{ external_id: DEVICE('01'), name: '01', features: [] }],
  });
  const app = new CrisisApp({
    gladys,
    logger: quiet,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    fetchImpl: net.fetch,
    store: createMemoryStore(),
  });
  registerHandlers(gladys, app, quiet);
  const calls = { vma: [], news: [] };
  const poll = app.poll.bind(app);
  app.poll = (kind, ...rest) => {
    calls[kind].push(clock.monotonic());
    return poll(kind, ...rest);
  };
  t.after(async () => {
    await app.stop();
    clock.close();
  });
  await gladys.connect();
  return { app, clock, calls };
}

test('real clock: the VMAs read every minute, never faster', async (t) => {
  const speed = 30; // one minute = 2 s of real time
  const { app, clock, calls } = await start(t, speed);
  await measurePeriod(calls.vma, { count: 3, period: MINUTE, speed });
  await app.stop();
  assert.equal(clock.pending, 0);
});

test('real clock: the news read every 10 minutes, never faster', async (t) => {
  const speed = 300; // ten minutes = 2 s of real time
  const { calls } = await start(t, speed);
  await measurePeriod(calls.news, { count: 2, period: 10 * MINUTE, speed });
});
