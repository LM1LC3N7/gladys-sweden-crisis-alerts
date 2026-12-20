// -----------------------------------------------------------------------------
// The app end to end on a virtual clock: readings, states, scene events and
// their deduplication in /data, failures, pauses, restarts.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import {
  DEVICE,
  F,
  HOUR,
  MINUTE,
  NOW,
  createFakeClock,
  createNet,
  eventsOf,
  json,
  makeApp,
  memoryLogger,
  newsItem,
  vma,
} from './helpers/app.js';

const states = (gladys, id) =>
  gladys.fake.states.filter((s) => s.device_feature_external_id === id);
const last = (gladys, id) => {
  const list = states(gladys, id);
  const s = list[list.length - 1];
  return s ? (s.text ?? s.state) : undefined;
};

test('start: one device per county, both kinds read (national and county), states and status', async (t) => {
  const { gladys, net } = await makeApp(t, { config: { counties: ['01', '12'] } });
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((d) => [d.external_id, d.name]),
    [
      [DEVICE('01'), 'Kris Stockholms län'],
      [DEVICE('12'), 'Kris Skåne län'],
    ],
  );
  assert.deepEqual(
    net.calls.map((c) => `${c.kind}:${c.query}`),
    ['vmas:national', 'vmas:01', 'vmas:12', 'news:national', 'news:01', 'news:12'],
  );
  assert.match(
    net.calls[0].headers['User-Agent'],
    /^gladys-sweden-crisis-alerts\/\d+\.\d+\.\d+ \(\+https:/,
  );
  assert.equal(last(gladys, F('01', 'vma_count')), 0);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'No VMA in force');
  assert.equal(last(gladys, F('12', 'news_headline')), 'No current news');
  const status = gladys.fake.connectionStatus;
  assert.equal(status.connected, true);
  assert.match(status.message.en, /2 county\(ies\) read: 0 VMA.*Source: Krisinformation\.se/);
});

test('requests one at a time, a second apart, never faster than the intervals', async (t) => {
  const clock = createFakeClock();
  const net = createNet({ clock });
  const { clock: c } = await makeApp(t, { clock, net, config: { counties: ['01', '12'] } });
  const gaps = net.calls.slice(1).map((call, i) => call.at - net.calls[i].at);
  assert.ok(
    gaps.every((g) => g >= 1000),
    String(gaps),
  );
  const vmaFirst = net.count('vmas');
  await c.advance(49 * 1000);
  assert.equal(net.count('vmas'), vmaFirst, 'no VMA poll before a minute');
  await c.advance(10 * 1000);
  assert.equal(net.count('vmas'), vmaFirst * 2);
  assert.equal(net.count('news'), 3, 'news every 10 minutes');
  await c.advance(10 * MINUTE);
  assert.equal(net.count('news'), 6);
});

test('nothing is read while no device exists; reading starts when one is created', async (t) => {
  const { gladys, net, clock } = await makeApp(t, { config: { counties: ['01'] }, created: [] });
  assert.equal(net.calls.length, 0);
  assert.match(gladys.fake.connectionStatus.message.en, /Discovery/);
  await gladys.fake.deviceCreated({ external_id: DEVICE('01'), name: 'x', features: [] });
  await clock.advance(5000);
  assert.equal(net.count('vmas'), 2);
});

test('a VMA fires vma_issued once, after its deduplication is saved; an update fires again', async (t) => {
  const clock = createFakeClock();
  const net = createNet({ clock });
  const store = createMemoryStore();
  const order = [];
  const save = store.save;
  store.save = async (data) => {
    await save(data);
    order.push(['save', Object.keys(data.announced).length]);
  };
  const { gladys } = await makeApp(t, { clock, net, store });
  const publish = gladys.publishSceneEvent.bind(gladys);
  gladys.publishSceneEvent = (key, data) => {
    order.push(['event', key]);
    return publish(key, data);
  };
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  const issued = eventsOf(gladys, 'vma_issued');
  assert.equal(issued.length, 1);
  const data = issued[0].data;
  assert.equal(data.county, DEVICE('01'));
  assert.equal(data.kind, 'new');
  assert.equal(data.county_name, 'Stockholms län');
  assert.equal(data.headline, 'Rubrik V1');
  assert.equal(data.text, 'Gå inomhus och stäng dörrar och fönster.');
  assert.equal(data.source, 'Krisinformation.se');
  assert.equal(data.link, 'https://www.krisinformation.se/vma/V1');
  // The save with the announcement came before the event.
  const firstEvent = order.findIndex((o) => o[0] === 'event');
  assert.ok(
    order.slice(0, firstEvent).some((o) => o[0] === 'save' && o[1] === 1),
    JSON.stringify(order),
  );
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Rubrik V1');
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1, 'not twice');
  net.vmas['01'] = [vma('V1', { minutesAgo: 1, headline: 'Rubrik V1 uppdaterad' })];
  await clock.advance(MINUTE);
  const again = eventsOf(gladys, 'vma_issued');
  assert.equal(again.length, 2);
  assert.equal(again[1].data.kind, 'update');
});

test('the deduplication not saved: nothing sent, sent once it is saved', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, net } = await makeApp(t, { store });
  store.failSave = true;
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 0);
  assert.match(gladys.fake.connectionStatus.message.en, /\/data unreadable: scene triggers held/);
  store.failSave = false;
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1);
});

test('a slow /data save holds the event, never the loop', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, net } = await makeApp(t, { store });
  store.save = () => new Promise(() => {});
  net.vmas['01'] = [vma('V1')];
  const before = net.count('vmas');
  await clock.advance(3 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 0);
  assert.ok(net.count('vmas') >= before + 4, 'the loop goes on');
});

test('/data unreadable: no event at all, read again on its own timer, then events', async (t) => {
  const store = createMemoryStore({ announced: {} });
  store.unreadable = true;
  const clock = createFakeClock();
  const net = createNet({ clock });
  net.vmas['01'] = [vma('V1')];
  const { gladys } = await makeApp(t, { store, clock, net });
  assert.equal(eventsOf(gladys, 'vma_issued').length, 0);
  assert.equal(last(gladys, F('01', 'vma_count')), 1, 'the states do not wait for /data');
  assert.match(gladys.fake.connectionStatus.message.en, /\/data unreadable/);
  store.unreadable = false;
  await clock.advance(MINUTE + 1000);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1);
});

test('a restart never announces again what /data says was announced', async (t) => {
  const store = createMemoryStore();
  const clock = createFakeClock();
  const net = createNet({ clock });
  net.vmas['01'] = [vma('V1')];
  net.news['01'] = [newsItem('1316')];
  const first = await makeApp(t, { store, clock, net });
  assert.equal(eventsOf(first.gladys, 'vma_issued').length, 1);
  assert.equal(eventsOf(first.gladys, 'news_published').length, 1);
  await first.app.stop();
  await clock.advance(2 * MINUTE);
  const second = await makeApp(t, { store, clock, net });
  await clock.advance(11 * MINUTE);
  assert.equal(eventsOf(second.gladys, 'vma_issued').length, 0);
  assert.equal(eventsOf(second.gladys, 'news_published').length, 0);
});

test('a restart waits for the interval after the last attempt kept in /data', async (t) => {
  const clock = createFakeClock();
  const store = createMemoryStore({ attempts: { vma: NOW - 30 * 1000, news: NOW - 2 * MINUTE } });
  const net = createNet({ clock });
  await makeApp(t, { store, clock, net });
  assert.equal(net.calls.length, 0);
  await clock.advance(19 * 1000);
  assert.equal(net.count('vmas'), 0);
  await clock.advance(3000);
  assert.equal(net.count('vmas'), 2);
  assert.equal(net.count('news'), 0);
  await clock.advance(8 * MINUTE);
  assert.equal(net.count('news'), 2);
});

test('an attempt time in the future in /data is invalid: read at once', async (t) => {
  const clock = createFakeClock();
  const store = createMemoryStore({ attempts: { vma: NOW + HOUR, news: NOW + HOUR } });
  const net = createNet({ clock });
  await makeApp(t, { store, clock, net });
  assert.equal(net.count('vmas'), 2);
});

test('a VMA missing once stays; missing twice it ends (vma_ended "ended")', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.vmas['01'] = [];
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0);
  // Not ended yet: still in force for the states too (never "no VMA" first).
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Rubrik V1');
  await clock.advance(MINUTE);
  const ended = eventsOf(gladys, 'vma_ended');
  assert.equal(ended.length, 1);
  assert.equal(ended[0].data.reason, 'ended');
  assert.equal(ended[0].data.headline, 'Rubrik V1');
  assert.equal(last(gladys, F('01', 'vma_count')), 0);
  await clock.advance(3 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 1);
});

test('a cancelled VMA is no longer in force and ends at once (vma_ended "cancelled")', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.vmas['01'] = [vma('V1', { event: 'Cancel', minutesAgo: 0 })];
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 0);
  const ended = eventsOf(gladys, 'vma_ended');
  assert.equal(ended.length, 1);
  assert.equal(ended[0].data.reason, 'cancelled');
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 1);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1);
});

test('test VMAs are ignored; an old VMA counts but is not announced', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('T1', { isTest: true }), vma('OLD', { minutesAgo: 3 * 60 })];
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 0);
});

test('the age of an item is measured on the server clock (Date header)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  net.fail = (url, { query }) =>
    query === '01'
      ? json(net.vmas['01'], 200, { date: new Date(NOW + 5 * HOUR).toUTCString() })
      : undefined;
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 0);
});

test('national VMAs count for every county; other counties do not; national can be left out', async (t) => {
  const { gladys, clock, net } = await makeApp(t, { config: { counties: ['01'] } });
  net.vmas.national = [
    vma('N1', { county: 'x', area: [{ type: 'Country', description: 'Sverige' }] }),
    vma('S1', { county: 'Skåne län' }),
  ];
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Rubrik N1');
  const without = await makeApp(t, { config: { counties: ['01'], include_national: false } });
  without.net.vmas.national = net.vmas.national;
  // The county's own answer may list a national item too: left out as well.
  without.net.vmas['01'] = [vma('N2', { area: [{ type: 'Country', description: 'Sverige' }] })];
  await without.clock.advance(MINUTE);
  assert.equal(without.net.count('vmas', 'national'), 0);
  assert.equal(last(without.gladys, F('01', 'vma_count')), 0);
});

test('news: published once per item, national flag, fresh only', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.news.national = [
    newsItem('1315', { county: 'Sverige' }),
    newsItem('1300', { county: 'Sverige', minutesAgo: 600 }),
  ];
  net.news['01'] = [newsItem('1316')];
  await clock.advance(10 * MINUTE);
  const published = eventsOf(gladys, 'news_published');
  assert.deepEqual(published.map((e) => [e.data.id, e.data.national]).sort(), [
    ['1315', true],
    ['1316', false],
  ]);
  assert.equal(last(gladys, F('01', 'news_count')), 3);
  await clock.advance(10 * MINUTE);
  assert.equal(eventsOf(gladys, 'news_published').length, 2);
});

test('a failing county request: last values kept, then "unknown" (never 0) after 3 failures', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  const counts = states(gladys, F('01', 'vma_count')).length;
  net.fail = (url, { query }) => {
    if (query === '01') throw new TypeError('fetch failed');
  };
  await clock.advance(2 * MINUTE);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Rubrik V1');
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Unknown: no recent reading');
  assert.equal(states(gladys, F('01', 'vma_count')).length, counts, 'no count published');
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /unreachable \(network error/);
  net.fail = undefined;
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Rubrik V1');
});

test('the national request failing makes every county incomplete (a national VMA may be missing)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.fail = (url, { query }) =>
    query === 'national' ? json('<html>oops</html>', 200) : undefined;
  await clock.advance(4 * MINUTE);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Unknown: no recent reading');
  assert.match(gladys.fake.connectionStatus.message.en, /not JSON/);
});

test('an empty county list after an error is never "no VMA": a VMA in force stays', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.fail = (url, { query }) => (query === '01' ? json({ error: 'x' }, 200) : undefined);
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0);
});

test('a 429 pauses every request (Retry-After, at least a minute), kept in /data, doubling', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, net } = await makeApp(t, { store });
  net.fail = (url, { query }) =>
    query === '01' ? json('', 429, { 'retry-after': '300' }) : undefined;
  const before = net.calls.length;
  await clock.advance(MINUTE);
  assert.equal(net.calls.length, before + 2, 'stopped at the 429');
  assert.ok(store.data.pause.until >= NOW + 5 * MINUTE);
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /HTTP 429/);
  const during = net.calls.length;
  const saves = store.saves;
  await clock.advance(4 * MINUTE);
  assert.equal(net.calls.length, during, 'nothing during the pause');
  assert.equal(store.saves, saves, 'no poll (nor attempt written) during the pause');
  // Every request failing with a 5xx: the server is down, all wait (doubling).
  net.fail = () => json('', 503);
  await clock.advance(2 * MINUTE);
  assert.equal(store.data.pause.delay, 2 * MINUTE, 'doubled');
});

test('a pause kept in /data holds the requests after a restart', async (t) => {
  const store = createMemoryStore({
    pause: { until: NOW + 10 * MINUTE, delay: MINUTE, status: 429 },
  });
  const { net, clock, gladys } = await makeApp(t, { store });
  assert.equal(net.calls.length, 0);
  assert.equal(gladys.fake.states.length, 0, 'a county never read publishes nothing');
  await clock.advance(9 * MINUTE);
  assert.equal(net.calls.length, 0);
  await clock.advance(2 * MINUTE);
  assert.ok(net.count('vmas') >= 2);
});

test('a pause in /data longer than 6 h is invalid', async (t) => {
  const store = createMemoryStore({ pause: { until: NOW + 7 * HOUR, delay: MINUTE, status: 429 } });
  const { net } = await makeApp(t, { store });
  assert.equal(net.count('vmas'), 2);
});

test('the Test button never reads faster than the interval', async (t) => {
  const { gladys, net, clock } = await makeApp(t);
  const before = net.calls.length;
  const ack = await gladys.fake.action('test_connection', {});
  assert.equal(ack.success, true);
  assert.equal(net.calls.length, before);
  assert.match(ack.data.message.en, /Stockholms län: 0 VMA\(s\) in force, 0 news item\(s\)/);
  assert.match(ack.data.message.en, /Source: Krisinformation\.se/);
  await clock.advance(MINUTE);
  assert.equal(net.count('vmas'), 4);
});

test('scene action: the last reading; unknown county or unknown VMAs fail', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1'), vma('V2', { minutesAgo: 1 })];
  await clock.advance(MINUTE);
  const ack = await gladys.fake.sceneAction('get_crisis_info', { county: DEVICE('01') });
  assert.equal(ack.success, true);
  assert.equal(ack.data.outputs.vma_count, 2);
  assert.equal(ack.data.outputs.vma_headlines, 'Rubrik V2\nRubrik V1');
  assert.match(
    ack.data.outputs.summary,
    /Stockholms län: 2 VMA\(s\) in force: Rubrik V2; Rubrik V1/,
  );
  assert.equal(ack.data.outputs.news_count, 0);
  const other = await gladys.fake.sceneAction('get_crisis_info', { county: DEVICE('12') });
  assert.equal(other.success, false);
  net.fail = () => {
    throw new TypeError('fetch failed');
  };
  await clock.advance(3 * MINUTE);
  const unknown = await gladys.fake.sceneAction('get_crisis_info', { county: DEVICE('01') });
  assert.equal(unknown.success, false);
});

test('getConfig failing in connected: retried, status said, then started', async (t) => {
  const { app, gladys, clock, net } = await makeApp(t, { connect: false });
  // The first call is the SDK's resynchronization; the second, the app's, fails.
  let calls = 0;
  const getConfig = gladys.getConfig.bind(gladys);
  gladys.getConfig = async () => {
    calls += 1;
    if (calls === 2) throw new Error('boom');
    return getConfig();
  };
  await gladys.connect();
  await clock.advance(0);
  assert.equal(net.calls.length, 0);
  assert.match(gladys.fake.connectionStatus.message.en, /configuration could not be read/);
  await clock.advance(15 * 1000);
  assert.equal(net.count('vmas'), 2);
  assert.ok(app);
});

test('stop: the request on the wire is cut, no timer, no request after', async (t) => {
  const clock = createFakeClock();
  const net = createNet({ clock });
  const { app } = await makeApp(t, { clock, net });
  await app.stop();
  const calls = net.calls.length;
  assert.equal(clock.pending.size, 0);
  await clock.advance(HOUR);
  assert.equal(net.calls.length, calls);
});

test('stop during a request: nothing it answers is used', async (t) => {
  const clock = createFakeClock();
  const net = createNet({ clock });
  let release;
  let signal;
  net.fail = (url, info, init) =>
    info.query === '01' && info.kind === 'vmas'
      ? new Promise((resolve) => {
          release = resolve;
          signal = init.signal;
        })
      : undefined;
  const { app, gladys } = await makeApp(t, { clock, net, connect: false });
  await gladys.connect();
  await clock.advance(1500);
  assert.equal(typeof release, 'function', 'the county request is on the wire');
  await app.stop();
  assert.equal(signal.aborted, true, 'the request on the wire is cut');
  release(json([vma('V1')]));
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 0);
  assert.equal(states(gladys, F('01', 'vma_count')).length, 0);
  assert.equal(net.count('news'), 0);
});

test('configuration changed: devices follow, readings of a removed county dropped', async (t) => {
  const { gladys, clock, net } = await makeApp(t, { config: { counties: ['01', '12'] } });
  await gladys.fake.configUpdated({ counties: ['12'] });
  await clock.advance(0);
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((d) => d.external_id),
    [DEVICE('12')],
  );
  const before = net.calls.length;
  await clock.advance(MINUTE);
  assert.deepEqual(
    net.calls.slice(before).map((c) => c.query),
    ['national', '12'],
  );
});

test('nothing logged but short reasons; no raw answer in the logs', async (t) => {
  const logger = memoryLogger();
  const { clock, net } = await makeApp(t, { logger });
  net.fail = () => json('<html>secret-looking page</html>', 500);
  await clock.advance(MINUTE);
  assert.ok(logger.lines.length > 0);
  assert.ok(logger.lines.every((l) => !l.includes('secret-looking')));
});

test('after a long stop, a VMA that ended meanwhile is not announced; a recent list is', async (t) => {
  const old = createMemoryStore({ active: { '01': { ids: ['V1'], at: NOW - 3 * HOUR } } });
  const a = await makeApp(t, { store: old });
  await a.clock.advance(2 * MINUTE);
  assert.equal(eventsOf(a.gladys, 'vma_ended').length, 0);
  const recent = createMemoryStore({ active: { '01': { ids: ['V1'], at: NOW - 10 * MINUTE } } });
  const b = await makeApp(t, { store: recent });
  await b.clock.advance(2 * MINUTE);
  assert.equal(eventsOf(b.gladys, 'vma_ended').length, 1);
});

test('announcements dated in the future in /data are invalid (announced again)', async (t) => {
  const store = createMemoryStore({ announced: { '01|vma|V1': { v: 'x', at: NOW + HOUR } } });
  const clock = createFakeClock();
  const net = createNet({ clock });
  net.vmas['01'] = [vma('V1')];
  const { gladys } = await makeApp(t, { store, clock, net });
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1);
  assert.equal(eventsOf(gladys, 'vma_issued')[0].data.kind, 'new');
});

// --- Review r1 -----------------------------------------------------------------

test('config saved, then Gladys reconnected, during a reading: the loop goes on (I1)', async (t) => {
  const { app, clock, net } = await makeApp(t);
  let release;
  net.fail = (url, { kind, query }) =>
    kind === 'vmas' && query === '01' && !release
      ? new Promise((resolve) => {
          release = resolve;
        })
      : undefined;
  await clock.advance(MINUTE);
  assert.equal(typeof release, 'function', 'the county request is on the wire');
  await app.start({ counties: ['01'] });
  await app.connected();
  await clock.advance(1000);
  release(json([]));
  const before = net.count('vmas');
  await clock.advance(3 * MINUTE);
  assert.ok(net.count('vmas') >= before + 4, `${net.count('vmas') - before} VMA request(s)`);
  assert.ok(clock.pending.size > 0, 'a timer is armed');
});

test('a 5xx on one county pauses that request only; the others are read every poll (I2)', async (t) => {
  const { gladys, clock, net, store } = await makeApp(t, { config: { counties: ['01', '12'] } });
  net.fail = (url, { kind, query }) =>
    kind === 'vmas' && query === '01' ? json('', 500) : undefined;
  net.vmas['12'] = [vma('S1', { county: 'Skåne län', minutesAgo: 0 })];
  const before12 = net.count('vmas', '12');
  const before01 = net.count('vmas', '01');
  await clock.advance(MINUTE);
  assert.ok(store.data.pauses['vma|01'].until > NOW, 'the request pause is kept in /data');
  await clock.advance(9 * MINUTE);
  assert.equal(net.count('vmas', '12') - before12, 10, 'Skåne read every minute');
  const tries01 = net.count('vmas', '01') - before01;
  assert.ok(tries01 >= 2 && tries01 <= 4, `01 paused and doubling (${tries01} tries)`);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1, 'the Skåne VMA is announced');
  assert.equal(store.data.pause, null, 'no pause of every request');
  assert.equal(last(gladys, F('12', 'vma_count')), 1);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Unknown: no recent reading');
  assert.match(gladys.fake.connectionStatus.message.en, /1 of 2 county\(ies\) unknown \(HTTP 500/);
});

test('a request pause kept in /data holds that request only after a restart', async (t) => {
  const store = createMemoryStore({
    pauses: { 'vma|01': { until: NOW + 5 * MINUTE, delay: 4 * MINUTE, status: 503 } },
  });
  const { net, clock } = await makeApp(t, { store });
  assert.equal(net.count('vmas', '01'), 0);
  assert.equal(net.count('vmas', 'national'), 1);
  assert.equal(net.count('news', '01'), 1);
  await clock.advance(5 * MINUTE);
  assert.ok(net.count('vmas', '01') >= 1);
});

test('a VMA ended, back, then gone again: ended twice (I3)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.vmas['01'] = [];
  await clock.advance(2 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 1);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1, 'back: not announced again');
  net.vmas['01'] = [];
  await clock.advance(2 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 2);
  await clock.advance(3 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 2);
});

test('missing, back, missing once: not ended (the count starts over) (M5b)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.vmas['01'] = [];
  await clock.advance(MINUTE);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.vmas['01'] = [];
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0);
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
});

test('VMAs with CAP identifiers or a body only are counted and announced (I4)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [
    vma('SE-SOS,2026-12-20,0001'),
    vma('a/b c'),
    vma('B1', { headline: '', pushMessage: '', preamble: '', bodyText: 'Gå inomhus.' }),
  ];
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 3);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 3);
  await clock.advance(2 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 3, 'derived identifiers are stable');
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0);
});

test('an unusable VMA makes the reading incomplete, never "no VMA" (I4)', async (t) => {
  const logger = memoryLogger();
  const { gladys, clock, net } = await makeApp(t, { logger });
  const counts = states(gladys, F('01', 'vma_count')).length;
  net.vmas['01'] = [vma('V1', { minutesAgo: 0 }), { identifier: 'Q1', area: [] }];
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1, 'the readable VMA is announced');
  assert.equal(states(gladys, F('01', 'vma_count')).length, counts, 'no count from it');
  await clock.advance(2 * MINUTE);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Unknown: no recent reading');
  assert.equal(gladys.fake.connectionStatus.connected, true, 'the server answers (M1)');
  assert.match(
    gladys.fake.connectionStatus.message.en,
    /^Incomplete reading: 1 VMA\(s\) unreadable/,
  );
  assert.doesNotMatch(gladys.fake.connectionStatus.message.en, /unreachable/);
  assert.ok(logger.lines.some((l) => /^warn .*1 unreadable item/.test(l)));
});

test('VMAs without dates: announced, and a text change is an update (I5)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1', { updated: null, published: null })];
  await clock.advance(MINUTE);
  net.vmas['01'] = [vma('V1', { updated: null, published: null, bodyText: 'Ny text.' })];
  await clock.advance(MINUTE);
  const issued = eventsOf(gladys, 'vma_issued');
  assert.deepEqual(
    issued.map((e) => e.data.kind),
    ['new', 'update'],
  );
  assert.equal(issued[1].data.text, 'Ny text.');
});

test('a date without offset is Stockholm time: an old VMA is not announced (I5)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  const local = (iso) => ({ updated: iso, published: iso });
  net.vmas['01'] = [
    vma('OLD', local('2026-12-19T10:00:00')),
    vma('NEW', local('2026-12-20T09:55:00')),
  ];
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 2);
  const issued = eventsOf(gladys, 'vma_issued');
  assert.deepEqual(
    issued.map((e) => [e.data.id, e.data.updated]),
    [['NEW', '2026-12-20T08:55:00.000Z']],
  );
});

test('a new update time alone is no update; a flapping text: one update per 5 min (M3)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  const updates = () => eventsOf(gladys, 'vma_issued').filter((e) => e.data.kind === 'update');
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  for (let i = 0; i < 3; i += 1) {
    net.vmas['01'] = [vma('V1', { minutesAgo: 4 - i })];
    await clock.advance(MINUTE);
  }
  assert.equal(updates().length, 0);
  net.vmas['01'] = [vma('V1', { bodyText: 'A' })];
  await clock.advance(MINUTE);
  net.vmas['01'] = [vma('V1', { bodyText: 'B' })];
  await clock.advance(MINUTE);
  net.vmas['01'] = [vma('V1', { bodyText: 'A' })];
  await clock.advance(MINUTE);
  assert.equal(updates().length, 1, 'once in 5 minutes');
  await clock.advance(3 * MINUTE);
  assert.equal(updates().length, 1, 'back to the announced text: nothing');
  net.vmas['01'] = [vma('V1', { bodyText: 'C' })];
  await clock.advance(MINUTE);
  assert.equal(updates().length, 2);
});

test('the national request down: a new county VMA is still announced (M1)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.fail = (url, { kind, query }) =>
    kind === 'vmas' && query === 'national' ? json('', 503) : undefined;
  await clock.advance(MINUTE);
  net.vmas['01'] = [vma('V1', { minutesAgo: 0 })];
  await clock.advance(2 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 1);
  net.vmas['01'] = [];
  await clock.advance(4 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0, 'never ended on an incomplete reading');
});

test('a 403 pauses every request, said as a refusal (M4)', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, net } = await makeApp(t, { store });
  net.fail = (url, { query }) => (query === 'national' ? json('', 403) : undefined);
  const before = net.calls.length;
  await clock.advance(MINUTE);
  assert.equal(net.calls.length, before + 1, 'stopped at the 403');
  assert.equal(store.data.pause.status, 403);
  assert.match(
    gladys.fake.connectionStatus.message.en,
    /Access refused by the server \(HTTP 403\)/,
  );
  assert.match(gladys.fake.connectionStatus.message.fr, /Accès refusé par le serveur/);
  const during = net.calls.length;
  await clock.advance(50 * 1000);
  assert.equal(net.calls.length, during, 'nothing during the pause');
});

test('a cancellation of a VMA never seen in force: ended only while recent (M5c)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('C0', { event: 'Cancel', minutesAgo: 3 * 60 })];
  await clock.advance(MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0);
  net.vmas['01'] = [vma('C1', { event: 'Cancel', minutesAgo: 1 })];
  await clock.advance(MINUTE);
  const ended = eventsOf(gladys, 'vma_ended');
  assert.deepEqual(
    ended.map((e) => [e.data.id, e.data.reason]),
    [['C1', 'cancelled']],
  );
});

test('the VMAs in force are saved again every 30 minutes while unchanged (M5d)', async (t) => {
  const store = createMemoryStore();
  const { clock, net } = await makeApp(t, { store });
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  const first = store.data.active['01'].at;
  await clock.advance(20 * MINUTE);
  assert.equal(store.data.active['01'].at, first);
  await clock.advance(11 * MINUTE);
  assert.ok(store.data.active['01'].at >= first + 30 * MINUTE);
});

test('a reading too old is unknown even without failures (pause) (M5e)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.fail = (url, { query }) =>
    query === 'national' ? json('', 429, { 'retry-after': '3600' }) : undefined;
  await clock.advance(4 * MINUTE);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Rubrik V1');
  await clock.advance(2 * MINUTE);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'Unknown: no recent reading');
});

test('the attempt time is saved before the request leaves (M5f)', async (t) => {
  const store = createMemoryStore();
  const { clock, net } = await makeApp(t, { store });
  let held = false;
  net.fail = (url, { kind }) => {
    if (kind !== 'vmas') return undefined;
    held = true;
    return new Promise(() => {});
  };
  await clock.advance(MINUTE);
  assert.ok(held, 'a VMA request is on the wire');
  assert.ok(store.data.attempts.vma >= NOW + 55 * 1000, 'saved before the answer');
});

test('news unknown after failures: their headline says so, no count (M5h)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  const counts = states(gladys, F('01', 'news_count')).length;
  net.fail = (url, { kind, query }) => {
    if (kind === 'news' && query === '01') throw new TypeError('fetch failed');
  };
  await clock.advance(31 * MINUTE);
  assert.equal(last(gladys, F('01', 'news_headline')), 'Unknown: no recent reading');
  assert.equal(states(gladys, F('01', 'news_count')).length, counts);
});

test('the first news reading announces the 3 newest only; later ones all (M7)', async (t) => {
  const clock = createFakeClock();
  const net = createNet({ clock });
  net.news.national = Array.from({ length: 12 }, (_, i) =>
    newsItem(String(1400 + i), { county: 'Sverige', minutesAgo: 20 + i }),
  );
  net.news['01'] = [newsItem('1316', { minutesAgo: 30 })];
  const { gladys } = await makeApp(t, { clock, net });
  assert.deepEqual(
    eventsOf(gladys, 'news_published').map((e) => e.data.id),
    ['1400', '1401', '1402'],
  );
  assert.equal(last(gladys, F('01', 'news_count')), 13);
  net.news['01'] = [newsItem('1317', { minutesAgo: 0 }), newsItem('1318', { minutesAgo: 0 })];
  await clock.advance(10 * MINUTE);
  assert.equal(eventsOf(gladys, 'news_published').length, 5);
});

test('/data failing when a VMA ends: the end is sent later with its headline (M8b)', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, net } = await makeApp(t, { store });
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  store.failSave = true;
  net.vmas['01'] = [];
  await clock.advance(3 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0);
  store.failSave = false;
  await clock.advance(MINUTE);
  const ended = eventsOf(gladys, 'vma_ended');
  assert.equal(ended.length, 1);
  assert.equal(ended[0].data.headline, 'Rubrik V1');
  assert.equal(ended[0].data.link, 'https://www.krisinformation.se/vma/V1');
});

test('/data unreadable: a VMA missing once still counts (the hold lives in memory) (I6)', async (t) => {
  const store = createMemoryStore();
  store.unreadable = true;
  const { gladys, clock, net } = await makeApp(t, { store });
  net.vmas['01'] = [vma('V1')];
  await clock.advance(MINUTE);
  net.vmas['01'] = [];
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  await clock.advance(MINUTE);
  assert.equal(last(gladys, F('01', 'vma_count')), 0);
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0, 'held: /data unreadable');
});

test('an unreadable VMA among 2 counties: partial status, still connected (M1)', async (t) => {
  const { gladys, clock, net } = await makeApp(t, { config: { counties: ['01', '12'] } });
  net.vmas['01'] = [{ identifier: 'Q1', area: [] }];
  await clock.advance(10 * MINUTE);
  const status = gladys.fake.connectionStatus;
  assert.equal(status.connected, true);
  assert.match(status.message.en, /^1 of 2 county\(ies\) unknown \(1 unreadable VMA/);
});

test('a network failure of every county is still "unreachable" (M1)', async (t) => {
  const { gladys, clock, net } = await makeApp(t);
  net.fail = () => {
    throw new TypeError('fetch failed');
  };
  await clock.advance(30 * MINUTE);
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /unreachable/);
});

test('a VMA held by /data that leaves before being sent: no end without a start (M2)', async (t) => {
  const store = createMemoryStore();
  const { gladys, clock, net } = await makeApp(t, { store });
  store.failSave = true;
  net.vmas['01'] = [vma('V2')];
  await clock.advance(MINUTE);
  net.vmas['01'] = [];
  await clock.advance(3 * MINUTE);
  store.failSave = false;
  await clock.advance(2 * MINUTE);
  assert.equal(eventsOf(gladys, 'vma_issued').length, 0, 'never sent');
  assert.equal(eventsOf(gladys, 'vma_ended').length, 0, 'so never ended');
  assert.equal(last(gladys, F('01', 'vma_count')), 0);
});

test('a stale "Cancel" still listed is written once, not at every reading (M3)', async (t) => {
  const store = createMemoryStore();
  const { clock, net } = await makeApp(t, { store });
  // The writes of 10 minutes with nothing listed (the readings' own times).
  const before = store.saves;
  await clock.advance(10 * MINUTE);
  const idle = store.saves - before;
  net.vmas['01'] = [vma('C0', { event: 'Cancel', minutesAgo: 3 * 60 })];
  await clock.advance(MINUTE);
  assert.ok(store.data.announced['01|end|C0'], 'remembered');
  const saves = store.saves;
  await clock.advance(10 * MINUTE);
  assert.equal(store.saves - saves, idle, 'nothing more written while it stays listed');
});

test('a request pause key that is not a request is dropped at the restart (M4b)', async (t) => {
  const store = createMemoryStore({
    pauses: {
      'vma|01': { until: NOW + 30 * MINUTE, delay: 4 * MINUTE, status: 503 },
      'test|01': { until: NOW + 30 * MINUTE, delay: 4 * MINUTE, status: 503 },
      'vma|1': { until: NOW + 30 * MINUTE, delay: 4 * MINUTE, status: 503 },
    },
  });
  const { clock, net } = await makeApp(t, { store });
  net.vmas['01'] = [vma('V1', { minutesAgo: 0 })];
  await clock.advance(MINUTE);
  assert.deepEqual(Object.keys(store.data.pauses), ['vma|01']);
});

test('a VMA missing once after a restart is counted, headed "headline not known" (M4c)', async (t) => {
  const store = createMemoryStore({ active: { '01': { ids: ['V1'], at: NOW } } });
  const { gladys } = await makeApp(t, { store });
  assert.equal(last(gladys, F('01', 'vma_count')), 1);
  assert.equal(last(gladys, F('01', 'vma_headline')), 'VMA in force (headline not known)');
});
