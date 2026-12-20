// -----------------------------------------------------------------------------
// The app against the SDK's fake Gladys, a scripted network (fake fetch by
// URL) and a virtual clock that only moves when the test says so (each read
// of the monotonic clock moves 1 µs, so a decision reading it twice is
// caught). Synthetic answers in the shape of the v3 OpenAPI: never real
// answers redistributed. Nothing touches the network.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { CrisisApp } from '../../src/app.js';
import { registerHandlers } from '../../src/handlers.js';
import { createMemoryStore } from '../../src/store.js';

export const SELECTOR = 'sweden-crisis-alerts';
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const API = 'https://api.krisinformation.se/v3';
// Sunday 20 December 2026, 10:00 in Stockholm (UTC+1).
export const NOW = Date.parse('2026-12-20T09:00:00Z');
export const DEVICE = (code) => `ext:${SELECTOR}:county:${code}`;
export const F = (code, key) => `ext:${SELECTOR}:county:${code}:${key}`;

/** Lets every pending promise run (a few event-loop turns). */
export async function settle(turns = 20) {
  for (let i = 0; i < turns; i += 1) await new Promise((r) => setImmediate(r));
}

export function createFakeClock(start = NOW) {
  const clock = { t: 0 };
  let nextId = 1;
  const pending = new Map();
  const timers = {
    setTimeout(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, at: clock.t + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
  };
  const monotonic = () => {
    clock.t += 0.001;
    return clock.t;
  };
  const now = () => Math.round(start + clock.t);
  async function advance(ms) {
    const target = clock.t + ms;
    await settle();
    let fired = 0;
    for (;;) {
      let next;
      for (const [id, timer] of pending) {
        if (timer.at <= target && (!next || timer.at < next.timer.at)) next = { id, timer };
      }
      if (!next) break;
      pending.delete(next.id);
      clock.t = Math.max(clock.t, next.timer.at);
      fired += 1;
      if (fired > 20_000) throw new Error('fake clock: runaway timers');
      next.timer.fn();
      await settle();
    }
    clock.t = Math.max(clock.t, target);
    await settle();
  }
  return { clock, timers, pending, monotonic, now, advance };
}

export const json = (body, status = 200, headers = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });

/**
 * A scripted Krisinformation: `data.vmas[query]` / `data.news[query]` are the
 * lists answered (query 'national' or a county code); `fail(url)` may return
 * a Response or throw instead. `calls` records every request.
 */
export function createNet({ vmas = {}, news = {}, clock } = {}) {
  const net = {
    vmas,
    news,
    fail: undefined,
    calls: [],
    fetch: async (url, init = {}) => {
      const u = new URL(url);
      const kind = u.pathname.endsWith('/vmas') ? 'vmas' : 'news';
      const query = u.searchParams.get('counties') ?? 'national';
      net.calls.push({ url, kind, query, headers: init.headers ?? {}, at: clock?.clock.t });
      const failed = await net.fail?.(url, { kind, query }, init);
      if (failed) return failed;
      const date = clock ? new Date(clock.now()).toUTCString() : undefined;
      return json(net[kind][query] ?? [], 200, date ? { date } : {});
    },
    count: (kind, query) =>
      net.calls.filter((c) => c.kind === kind && (!query || c.query === query)).length,
  };
  return net;
}

/** A synthetic VMA (VmaAlertResponse shape). `minutesAgo` dates it against NOW. */
export function vma(id, { county = 'Stockholms län', minutesAgo = 5, ...extra } = {}) {
  const at = new Date(NOW - minutesAgo * MINUTE).toISOString();
  return {
    identifier: id,
    pushMessage: `Testmeddelande ${id}`,
    updated: at,
    published: at,
    headline: `Rubrik ${id}`,
    preamble: 'Ingress till ett påhittat meddelande.',
    bodyText: 'Gå inomhus och stäng dörrar och fönster.',
    area: [{ type: 'County', description: county, coordinate: null, coordinateObject: null }],
    web: `https://www.krisinformation.se/vma/${id}`,
    language: 'sv',
    event: 'Alert',
    senderName: 'Påhittad avsändare',
    bodyLinks: [],
    sourceID: 1,
    isTest: false,
    ...extra,
  };
}

/** A synthetic news item (NewsResponse shape). */
export function newsItem(id, { county = 'Stockholms län', minutesAgo = 5, ...extra } = {}) {
  const at = new Date(NOW - minutesAgo * MINUTE).toISOString();
  const area =
    county === 'Sverige'
      ? [{ type: 'Country', description: 'Sverige' }]
      : [{ type: 'County', description: county }];
  return {
    identifier: id,
    contentId: Number(id) || 1,
    contentTypeName: 'newspage',
    updated: at,
    published: at,
    headline: `Nyhet ${id}`,
    preamble: 'En påhittad nyhet.',
    bodyText: 'Text.',
    area,
    web: `https://www.krisinformation.se/aktuellt/nyheter/${id}/`,
    language: 'sv',
    event: 'News',
    senderName: '',
    isPinned: false,
    ...extra,
  };
}

export const quiet = { info() {}, warn() {}, error() {}, debug() {} };

/** A logger that keeps its lines (to check that nothing secret or raw is logged). */
export function memoryLogger() {
  const lines = [];
  const log = (level) => (msg) => lines.push(`${level} ${msg}`);
  return { lines, info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') };
}

/**
 * The app, wired like the container, with the devices of `created` counties
 * already created by the user. `connect: false` leaves it unconnected.
 */
export async function makeApp(
  t,
  {
    config = { counties: ['01'] },
    created = config.counties ?? [],
    store = createMemoryStore(),
    clock = createFakeClock(),
    net = createNet({ clock }),
    logger = quiet,
    connect = true,
  } = {},
) {
  const gladys = createFakeGladys({
    selector: SELECTOR,
    config,
    devices: created.map((code) => ({ external_id: DEVICE(code), name: code, features: [] })),
  });
  const app = new CrisisApp({
    gladys,
    logger,
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    fetchImpl: net.fetch,
    store,
  });
  registerHandlers(gladys, app, quiet);
  t.after(() => app.stop());
  if (connect) {
    await gladys.connect();
    // The first polls (a second between two requests) are over after 10 s.
    await clock.advance(10 * SECOND);
  }
  return { app, gladys, clock, net, store };
}

/** The scene events of a key. */
export const eventsOf = (gladys, key) =>
  gladys.fake.sceneEvents.filter((e) => (e.key ?? e.trigger ?? e.event) === key);
