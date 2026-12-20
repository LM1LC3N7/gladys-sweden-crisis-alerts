// -----------------------------------------------------------------------------
// The integration: the counties chosen, their VMAs (read every minute by
// default) and news items (every 10 minutes), the device states, the scene
// events (announced only once their deduplication is saved in /data), the
// scene action, the status and the Test button. index.js only wires the SDK
// handlers to it (src/handlers.js). Nothing is ever commanded.
//
// Reading: for each kind (vmas, news), one request for the whole country
// (when national items are kept) and one per county (`?counties=<code>`),
// one at a time, REQUEST_GAP apart. A county is read completely only when its
// own request AND the national one succeeded and every VMA of them was
// readable: anything less leaves its last reading in place, and after
// STALE_FAILURES polls or the stale delay its states say "unknown" (never 0,
// never "no alert"); a VMA well read in an incomplete reading is still
// announced. A 429 or a 403 pauses every request; a 5xx pauses its own
// request only, unless no request of the reading succeeded (what the server
// asks, at least a minute, doubling up to 6 h), kept in /data.
//
// The end of a VMA: missing from MISSING_READINGS complete readings in a row
// (or cancelled). Until then it still counts in the states ("in force", its
// last headline): the count, the headline and vma_ended agree.
//
// Clocks: the monotonic clock for every wait and decision of this process;
// the wall clock only for /data (attempt times, pause end, announcement dates)
// and the age of an item, compared with the server's Date header when it has
// one.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import {
  ANNOUNCED_MAX,
  ANNOUNCED_TTL,
  API_URL,
  CONFIG_RETRY_MAX,
  CONFIG_RETRY_MIN,
  DAY,
  END_REASONS,
  EVENT_MAX_AGE,
  LIMITS,
  MAX_COUNTIES,
  MINUTE,
  MISSING_READINGS,
  NEWS_FIRST_MAX,
  PAUSE_MAX,
  PAUSE_MIN,
  REQUEST_GAP,
  SCENE_TRIGGERS,
  SOURCE,
  SOURCE_URL,
  STALE_FACTOR,
  STALE_FAILURES,
  STALE_MIN,
  STATE_HEARTBEAT,
  STORE_RETRY,
  STORE_WAIT,
  UPDATE_GAP,
  VMA_KINDS,
} from './constants.js';
import { COUNTIES, countiesOf, isCounty, isNational } from './counties.js';
import { buildDevice, countyOfDevice, countyStates, idsOf } from './devices.js';
import { HttpError, getJsonArray } from './http.js';
import { lines, text, word, WORDS } from './i18n.js';
import { areaText, byNewest, cut, itemsOf } from './model.js';
import { FileStore } from './store.js';

const defaultTimers = { setTimeout, clearTimeout };
const defaultMonotonic = () => performance.now();
const KINDS = ['vma', 'news'];
const NATIONAL = 'national';
// The VMAs in force are saved at least this often while unchanged.
const ACTIVE_REFRESH = 30 * MINUTE;
// The test button waits for a running poll at most this long.
const TEST_WAIT = 20_000;

/** A short, safe text of an error for the status and the logs (never a stack). */
export function problemOf(err) {
  if (err instanceof HttpError) return err.message;
  return 'internal error, see the logs';
}

/**
 * The version of an item kept for the deduplication: the digest of its texts,
 * then its update time as published. Only the digest decides an update.
 */
const versionOf = (item) => `${item.print}|${item.updatedText ?? ''}`;
const printOf = (version) => String(version ?? '').split('|')[0];
const QUERY_KEY = /^(vma|news)\|(national|\d{2})$/;

const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
const str = (value) => (value ? cut(value, LIMITS.event) : null);

export class CrisisApp {
  constructor({
    gladys,
    logger = createLogger({ name: 'sweden-crisis-alerts' }),
    now = Date.now,
    monotonic = defaultMonotonic,
    timers = defaultTimers,
    fetchImpl = (...args) => globalThis.fetch(...args),
    store = new FileStore({ name: 'sweden-crisis-alerts.json' }),
    api = API_URL,
  }) {
    this.gladys = gladys;
    this.log = logger;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.fetchImpl = fetchImpl;
    this.store = store;
    this.api = api;
    this.config = normalizeConfig({});
    /** kind -> Map(code -> { items, cancelled, okAt, date, failures, reason }). */
    this.readings = { vma: new Map(), news: new Map() };
    /** "code|vma|id", "code|end|id", "code|news|id" -> { v, at (wall) }: already announced. */
    this.announced = new Map();
    /** code -> { ids, at (wall) }: the VMAs in force at the last complete reading. */
    this.active = {};
    /** "code|id" -> readings in a row without that VMA. */
    this.missing = new Map();
    /** "code|id" -> the last VMA seen (its texts for vma_ended). */
    this.lastVma = new Map();
    /** { until (wall), delay, status } of a 429/403/5xx pause; `pauseEnd` monotonic. */
    this.pause = null;
    this.pauseEnd = undefined;
    this.pauseStreak = 0;
    /** "kind|query" -> { until (wall), end (mono), delay, status }: a 5xx of one request. */
    this.queryPauses = new Map();
    /** VMAs whose announcement is held by /data (code|id): never ended unsent. */
    this.unsent = new Set();
    /** "code|vma|id" -> monotonic time of its last "update" event. */
    this.updatedAt = new Map();
    /** Counties whose first news reading is done (NEWS_FIRST_MAX). */
    this.newsFirst = new Set();
    /** kind -> wall time of the last attempt (kept in /data); `lastStart` monotonic. */
    this.attempts = {};
    this.lastStart = {};
    this.lastRequest = -Infinity;
    this.loaded = false;
    this.storeRead = null;
    this.held = false;
    this.ticking = null;
    this.tickingGen = -1;
    this.aborter = new AbortController();
    this.sleepers = new Set();
    this.timerIds = {};
    this.gen = 0;
    this.stopped = true;
    this.configDelay = 0;
    this.lastStatus = undefined;
  }

  // --- Timers --------------------------------------------------------------------------

  setTimer(name, ms, fn) {
    this.clearTimer(name);
    if (this.stopped) return;
    const gen = this.gen;
    this.timerIds[name] = this.timers.setTimeout(
      () => {
        delete this.timerIds[name];
        if (this.stale(gen)) return;
        Promise.resolve()
          .then(fn)
          .catch((err) => this.log.error(`${name} failed (${err?.name ?? 'Error'})`));
      },
      Math.max(0, ms),
    );
  }

  clearTimer(name) {
    if (this.timerIds[name] !== undefined) {
      this.timers.clearTimeout(this.timerIds[name]);
      delete this.timerIds[name];
    }
  }

  clearAllTimers() {
    for (const name of Object.keys(this.timerIds)) this.clearTimer(name);
  }

  /** Waits `ms` (monotonic timers); cut short by stop(), the caller then checks stale(). */
  sleep(ms) {
    return new Promise((resolve) => {
      const sleeper = { resolve };
      sleeper.id = this.timers.setTimeout(() => {
        this.sleepers.delete(sleeper);
        resolve();
      }, ms);
      this.sleepers.add(sleeper);
    });
  }

  wakeSleepers() {
    for (const sleeper of this.sleepers) {
      this.timers.clearTimeout(sleeper.id);
      sleeper.resolve();
    }
    this.sleepers.clear();
  }

  stale(gen) {
    return this.stopped || gen !== this.gen;
  }

  // --- Lifecycle -----------------------------------------------------------------------

  /** Every (re)connection to Gladys: the config (retried for ever), then start. */
  async connected() {
    const gen = ++this.gen;
    this.stopped = false;
    this.lastStatus = undefined;
    // What Gladys holds may be older than this process: published again.
    this.gladys.forgetPublishedStates?.();
    this.clearTimer('config');
    let config;
    try {
      config = await this.gladys.getConfig();
    } catch (err) {
      if (this.stale(gen)) return;
      this.configDelay = Math.min(
        CONFIG_RETRY_MAX,
        Math.max(CONFIG_RETRY_MIN, this.configDelay * 2),
      );
      this.log.warn(
        `Configuration not read (${err?.name ?? 'Error'}): again in ${this.configDelay / 1000} s`,
      );
      await this.setStatus(false, text('configUnread'));
      this.setTimer('config', this.configDelay, () => this.connected());
      return;
    }
    if (this.stale(gen)) return;
    this.configDelay = 0;
    await this.start(config);
  }

  async start(rawConfig) {
    this.clearAllTimers();
    const gen = ++this.gen;
    this.stopped = false;
    this.lastStatus = undefined;
    if (this.aborter.signal.aborted) this.aborter = new AbortController();
    this.config = normalizeConfig(rawConfig ?? {});
    if (this.config.droppedCounties > 0) {
      this.log.warn(text('tooManyCounties', { max: MAX_COUNTIES }).en);
    }
    this.forgetOtherCounties();
    await this.loadStore();
    if (this.stale(gen)) return;
    await this.scan();
    if (this.stale(gen)) return;
    this.setTimer('tick', 0, () => this.runTick());
  }

  async stop() {
    this.stopped = true;
    this.gen += 1;
    this.clearAllTimers();
    this.wakeSleepers();
    // The request on the wire is cut: nothing it answers is used.
    this.aborter.abort();
    // A slow /data never holds the stop.
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, STORE_WAIT);
    });
    try {
      await Promise.race([Promise.resolve(this.store.flush?.()).catch(() => {}), late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  /** The readings of the counties no longer chosen are dropped. */
  forgetOtherCounties() {
    const kept = new Set(this.config.counties);
    for (const kind of KINDS) {
      for (const code of this.readings[kind].keys()) {
        if (!kept.has(code)) this.readings[kind].delete(code);
      }
    }
    for (const key of this.missing.keys()) {
      if (!kept.has(key.split('|')[0])) this.missing.delete(key);
    }
  }

  // --- /data ---------------------------------------------------------------------------

  /**
   * Reads /data once, waited for STORE_WAIT at most (a slow /data never holds
   * the start). Unreadable or still reading: read again on its own timer, a
   * late answer merged when it comes. Never written before it was read.
   */
  async loadStore() {
    if (this.loaded) return;
    if (!this.storeRead) {
      this.storeRead = Promise.resolve()
        .then(() => this.store.load())
        .then(
          (data) => {
            this.storeRead = null;
            if (this.loaded) return;
            this.loaded = true;
            try {
              this.merge(data);
            } catch (err) {
              this.log.warn(`/data: unexpected content ignored (${err?.name ?? 'Error'})`);
            }
          },
          (err) => {
            this.storeRead = null;
            this.log.warn(
              `/data unreadable (${err?.message ?? 'error'}): not written until it reads`,
            );
          },
        );
    }
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, STORE_WAIT);
    });
    try {
      await Promise.race([this.storeRead, late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
    if (!this.loaded) {
      this.setTimer('store', STORE_RETRY, () => this.loadStore());
    }
  }

  /** What /data held, under what this process already knows. Dates in the future are invalid. */
  merge(data) {
    const now = this.now();
    const mono = this.monotonic();
    const entries = Object.entries(data?.announced ?? {});
    for (const [key, raw] of entries.slice(-ANNOUNCED_MAX)) {
      const at = Number(raw?.at);
      if (typeof key !== 'string' || key.length > 200 || this.announced.has(key)) continue;
      if (!Number.isFinite(at) || at > now || at < now - ANNOUNCED_TTL) continue;
      const v = typeof raw?.v === 'string' ? raw.v.slice(0, 60) : '';
      this.announced.set(key, { v, at });
    }
    for (const [code, raw] of Object.entries(data?.active ?? {})) {
      const at = Number(raw?.at);
      if (!isCounty(code) || this.active[code] || !Array.isArray(raw?.ids)) continue;
      if (!Number.isFinite(at) || at > now) continue;
      const ids = raw.ids.filter((id) => typeof id === 'string' && id.length <= 128).slice(0, 200);
      this.active[code] = { ids, at };
    }
    for (const kind of KINDS) {
      const at = Number(data?.attempts?.[kind]);
      if (this.lastStart[kind] !== undefined || !Number.isFinite(at)) continue;
      if (at > now || at < now - DAY) continue;
      // The wall time only carries the attempt across the restart.
      this.attempts[kind] = at;
      this.lastStart[kind] = mono - (now - at);
    }
    const until = Number(data?.pause?.until);
    if (!this.pause && Number.isFinite(until) && until > now && until <= now + PAUSE_MAX) {
      this.pause = {
        until,
        delay: Math.min(PAUSE_MAX, Math.max(PAUSE_MIN, Number(data.pause.delay) || PAUSE_MIN)),
        status: Number(data.pause.status) || 0,
      };
      this.pauseEnd = mono + (until - now);
      this.pauseStreak = this.pause.delay;
    }
    for (const [key, raw] of Object.entries(data?.pauses ?? {})) {
      const at = Number(raw?.until);
      if (!QUERY_KEY.test(key) || this.queryPauses.has(key)) continue;
      if (!Number.isFinite(at) || at <= now || at > now + PAUSE_MAX) continue;
      const status = Number(raw.status) || 0;
      this.queryPauses.set(key, {
        until: at,
        end: mono + (at - now),
        delay: Math.min(PAUSE_MAX, Math.max(PAUSE_MIN, Number(raw.delay) || PAUSE_MIN)),
        status,
      });
    }
  }

  snapshot({ announced = this.announced, active = this.active } = {}) {
    return {
      v: 1,
      announced: Object.fromEntries(announced),
      active,
      attempts: this.attempts,
      pause: this.pause,
      pauses: Object.fromEntries(
        [...this.queryPauses]
          .filter(([, p]) => p.until > this.now())
          .map(([key, p]) => [key, { until: p.until, delay: p.delay, status: p.status }]),
      ),
    };
  }

  /** Saves /data; true when written. Never before it was read (it would erase it). */
  async save(parts) {
    if (!this.loaded) return false;
    try {
      await this.store.save(this.snapshot(parts));
      return true;
    } catch (err) {
      this.log.warn(`/data not written (${err?.code ?? err?.name ?? 'Error'})`);
      return false;
    }
  }

  /** Saves, waited for STORE_WAIT at most (a slow /data never holds a request). */
  async saveSoon(parts) {
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(() => resolve(false), STORE_WAIT);
    });
    try {
      return await Promise.race([this.save(parts), late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  // --- Devices -------------------------------------------------------------------------

  async scan() {
    const devices = this.config.counties.map((code) =>
      buildDevice(this.gladys, code, this.config.language),
    );
    await this.gladys
      .publishDiscoveredDevices(devices)
      .catch((err) => this.log.warn(`Discovery not published (${err?.name ?? 'Error'})`));
  }

  /** The counties chosen whose device the user created: what the loop reads. */
  watched() {
    const created = new Set((this.gladys.devices ?? []).map((d) => d.external_id));
    return this.config.counties.filter((code) => created.has(idsOf(this.gladys, code).device));
  }

  async onDeviceCreated(device) {
    const code = countyOfDevice(device?.external_id);
    if (!code || this.stopped) return;
    // A poll only if one is due: creating a device never reads faster.
    this.setTimer('tick', 0, () => this.runTick());
  }

  // --- Loop ----------------------------------------------------------------------------

  interval(kind) {
    return kind === 'vma' ? this.config.vmaInterval : this.config.newsInterval;
  }

  dueAt(kind) {
    const last = this.lastStart[kind];
    return last === undefined ? -Infinity : last + this.interval(kind);
  }

  /**
   * One tick at a time (the timer, a device created and the Test button share
   * it). A tick of an older generation (config saved, Gladys reconnected while
   * it reads) is never shared: a new tick runs after it, so the loop of the
   * new generation always goes on.
   */
  runTick() {
    if (this.ticking && this.tickingGen === this.gen) return this.ticking;
    const previous = this.ticking ?? Promise.resolve();
    const ticking = previous
      .catch(() => {})
      .then(() => this.tick())
      .finally(() => {
        if (this.ticking === ticking) this.ticking = null;
      });
    this.ticking = ticking;
    this.tickingGen = this.gen;
    return ticking;
  }

  async tick() {
    const gen = this.gen;
    if (this.stale(gen)) return;
    const watched = this.watched();
    let mono = this.monotonic();
    const paused = this.pauseEnd !== undefined && this.pauseEnd > mono;
    if (!paused && watched.length > 0) {
      for (const kind of KINDS) {
        if (this.dueAt(kind) > mono) continue;
        await this.poll(kind, watched, gen);
        if (this.stale(gen)) return;
        mono = this.monotonic();
        if (this.pauseEnd !== undefined && this.pauseEnd > mono) break;
      }
    }
    if (this.stale(gen)) return;
    await this.publishStates(watched);
    if (this.stale(gen)) return;
    await this.updateStatus(watched);
    if (this.stale(gen)) return;
    // Next wake: the next due poll, the pause end, and at least every minute
    // (an unknown county is shown as such even while nothing is read).
    mono = this.monotonic();
    let next = mono + MINUTE;
    if (watched.length > 0) {
      for (const kind of KINDS) next = Math.min(next, Math.max(mono, this.dueAt(kind)));
    }
    if (this.pauseEnd !== undefined && this.pauseEnd > mono) {
      next = Math.max(next, Math.min(this.pauseEnd, mono + MINUTE));
    }
    this.setTimer('tick', next - mono, () => this.runTick());
  }

  /** One poll of a kind: the attempt time saved first, then the requests, then the events. */
  async poll(kind, watched, gen) {
    this.lastStart[kind] = this.monotonic();
    this.attempts[kind] = this.now();
    await this.saveSoon();
    if (this.stale(gen)) return;
    const results = await this.readAll(kind, watched, gen);
    if (this.stale(gen)) return;
    await this.apply(kind, watched, results, gen);
  }

  url(kind, code) {
    const path = kind === 'vma' ? 'vmas' : 'news';
    return code === NATIONAL ? `${this.api}/${path}` : `${this.api}/${path}?counties=${code}`;
  }

  /**
   * The answers of one kind: Map(query -> { items, date } | { error, items? }).
   * An answer with unreadable VMAs is an error that still carries the VMAs
   * read (announced, never taken as the whole list).
   */
  async readAll(kind, watched, gen) {
    const queries = [...(this.config.includeNational ? [NATIONAL] : []), ...watched];
    const results = new Map();
    let slowDown = false;
    let answered = 0;
    const serverErrors = [];
    for (const query of queries) {
      const key = `${kind}|${query}`;
      const mono = this.monotonic();
      if (this.pauseEnd !== undefined && this.pauseEnd > mono) {
        results.set(query, { error: new HttpError('status', 'paused') });
        continue;
      }
      const own = this.queryPauses.get(key);
      if (own && own.end > mono) {
        results.set(query, {
          error: new HttpError('status', `HTTP ${own.status}, paused`, { status: own.status }),
        });
        continue;
      }
      const wait = this.lastRequest + REQUEST_GAP - this.monotonic();
      if (wait > 0) await this.sleep(wait);
      if (this.stale(gen)) return results;
      this.lastRequest = this.monotonic();
      try {
        const { data, date } = await getJsonArray(this.fetchImpl, this.url(kind, query), {
          now: this.now,
          timers: this.timers,
          signal: this.aborter.signal,
        });
        if (this.stale(gen)) return results;
        answered += 1;
        this.queryPauses.delete(key);
        const { items, dropped } = itemsOf(data, kind);
        if (dropped > 0) {
          this.log.warn(`Reading ${kind} (${query}): ${dropped} unreadable item(s)`);
        }
        // An unreadable VMA may be one in force: the reading is incomplete.
        if (dropped > 0 && kind === 'vma') {
          const error = new HttpError('parse', `${dropped} unreadable VMA(s) in the answer`);
          error.unreadable = dropped;
          results.set(query, { items, date, error });
        } else {
          results.set(query, { items, date });
        }
      } catch (err) {
        if (this.stale(gen)) return results;
        results.set(query, { error: err });
        this.log.warn(`Reading ${kind} (${query}) failed: ${problemOf(err)}`);
        const status = err instanceof HttpError ? err.status : undefined;
        if (status === 429 || status === 403) {
          // Aimed at the address: every request waits.
          slowDown = true;
          await this.startPause(err);
        } else if (status >= 500) {
          slowDown = true;
          serverErrors.push([key, err]);
        }
      }
    }
    if (this.stale(gen)) return results;
    if (serverErrors.length > 0) {
      const globalPause = this.pauseEnd !== undefined && this.pauseEnd > this.monotonic();
      // Nothing answered: the server is down, every request waits. Otherwise
      // only the failing requests wait; the others go on at their interval.
      if (answered === 0 && !globalPause) await this.startPause(serverErrors.at(-1)[1]);
      else if (answered > 0) {
        for (const [key, err] of serverErrors) this.pauseQuery(key, err);
        await this.saveSoon();
      }
    }
    // A whole poll without a 429/403/5xx ends the doubling.
    if (!slowDown && !this.stale(gen)) this.pauseStreak = 0;
    return results;
  }

  /** A 429, a 403, or a 5xx of every request: all paused (Retry-After, doubling), kept in /data. */
  async startPause(err) {
    this.pauseStreak = Math.min(PAUSE_MAX, Math.max(PAUSE_MIN, this.pauseStreak * 2));
    const wait = Math.min(PAUSE_MAX, Math.max(this.pauseStreak, err.retryAfter ?? 0));
    this.pause = { until: this.now() + wait, delay: this.pauseStreak, status: err.status };
    this.pauseEnd = this.monotonic() + wait;
    await this.saveSoon();
  }

  /** A 5xx of one request while others answer: that request alone paused (doubling). */
  pauseQuery(key, err) {
    const before = this.queryPauses.get(key);
    const delay = Math.min(PAUSE_MAX, Math.max(PAUSE_MIN, (before?.delay ?? 0) * 2));
    const wait = Math.min(PAUSE_MAX, Math.max(delay, err.retryAfter ?? 0));
    this.queryPauses.set(key, {
      until: this.now() + wait,
      end: this.monotonic() + wait,
      delay,
      status: err.status,
    });
  }

  /** Does an item of another answer concern the county (its own answer always does)? */
  concerns(item, code) {
    if (countiesOf(item.areas).has(code)) return true;
    return this.config.includeNational && isNational(item.areas);
  }

  /** The items of a county: its own answer, then those of the others that concern it. */
  itemsFor(code, own, pool) {
    const items = new Map();
    for (const item of own) {
      // Without national items, one that only covers the whole country is left out.
      if (!this.config.includeNational && isNational(item.areas)) {
        if (!countiesOf(item.areas).has(code)) continue;
      }
      items.set(item.id, item);
    }
    for (const item of pool)
      if (!items.has(item.id) && this.concerns(item, code)) items.set(item.id, item);
    return [...items.values()].filter((i) => !i.test).sort(byNewest);
  }

  /** The readings of the counties read completely, then the events, then their commit. */
  async apply(kind, watched, results, gen) {
    const national = results.get(NATIONAL);
    const pool = [];
    for (const result of results.values()) if (result.items) pool.push(...result.items);
    const mono = this.monotonic();
    const complete = [];
    // county -> { items, date } read in an incomplete reading: announced only.
    const partial = new Map();
    for (const code of watched) {
      const own = results.get(code);
      const failure = own?.error ?? national?.error;
      const record = this.readings[kind].get(code);
      if (!own || failure) {
        this.readings[kind].set(code, {
          ...(record ?? { items: [], cancelled: [], okAt: undefined }),
          failures: (record?.failures ?? 0) + 1,
          reason: failure ? problemOf(failure) : 'not read',
          unreadable: failure?.unreadable ?? 0,
        });
        // What was well read is still announced (never ended, never counted).
        const read = this.itemsFor(code, own?.items ?? [], pool);
        if (read.length > 0) partial.set(code, { items: read, date: own?.date ?? national?.date });
        continue;
      }
      const kept = this.itemsFor(code, own.items, pool);
      this.readings[kind].set(code, {
        items: kept.filter((i) => !i.cancelled),
        cancelled: kept.filter((i) => i.cancelled),
        okAt: mono,
        date: own.date ?? national?.date,
        failures: 0,
        reason: undefined,
        unreadable: 0,
      });
      complete.push(code);
    }
    if (complete.length === 0 && partial.size === 0) return;
    const out =
      kind === 'vma' ? this.vmaEvents(complete, partial) : this.newsEvents(complete, partial);
    const { additions, removals, events, active } = out;
    const now = this.now();
    // The VMAs in force are written when they change, or every ACTIVE_REFRESH
    // (their date tells a restart whether what ended meanwhile is still news).
    const activeChanged =
      active &&
      Object.entries(active).some(([code, next]) => {
        const before = this.active[code];
        const same = (a, b) => [...a].sort().join('\n') === [...b].sort().join('\n');
        return !before || !same(before.ids, next.ids) || now - before.at >= ACTIVE_REFRESH;
      });
    if (additions.length === 0 && removals.length === 0 && !activeChanged) {
      out.commit(true);
      return;
    }
    const announced = new Map(this.announced);
    for (const key of removals) announced.delete(key);
    for (const [key, value] of additions) {
      announced.delete(key);
      announced.set(key, value);
    }
    for (const [key, value] of announced) {
      if (value.at < now - ANNOUNCED_TTL) announced.delete(key);
    }
    while (announced.size > ANNOUNCED_MAX) announced.delete(announced.keys().next().value);
    const nextActive = activeChanged ? { ...this.active, ...active } : this.active;
    // The deduplication saved first: an event is never sent twice, even
    // across a restart. Not saved: nothing sent, everything tried again.
    const saved = await this.saveSoon({ announced, active: nextActive });
    if (this.stale(gen)) return;
    if (!saved) {
      this.held = true;
      // What ended stays "in force" in memory, so its end is tried again
      // (with its headline and link: nothing of it is forgotten).
      if (out.heldActive) this.active = { ...this.active, ...out.heldActive };
      out.commit(false);
      if (events.length > 0)
        this.log.warn(`${events.length} scene event(s) held: /data not written`);
      return;
    }
    this.held = false;
    this.announced = announced;
    this.active = nextActive;
    out.commit(true);
    for (const event of events) {
      if (this.stale(gen)) return;
      await this.gladys
        .publishSceneEvent(event.key, event.data)
        .catch((err) => this.log.warn(`Scene event ${event.key} failed (${err?.name ?? 'Error'})`));
    }
  }

  /**
   * Is an item recent enough to be announced (its time against the server's
   * clock)? An item without a readable date is announced when first seen or
   * changed (its age cannot be known; a date without offset is read as
   * Stockholm time, see model.js).
   */
  fresh(at, reference) {
    if (at === null || at === undefined) return true;
    return reference - at <= EVENT_MAX_AGE;
  }

  common(code, item) {
    return {
      county: idsOf(this.gladys, code).device,
      county_name: COUNTIES[code],
      id: item.id,
      headline: str(item.headline),
      link: item.web ?? SOURCE_URL,
      source: SOURCE,
    };
  }

  /**
   * The VMA events of the counties read completely (`codes`) and of those
   * read in part (`partial`: announced only, never ended). The memory of this
   * process (missing counts, last VMAs) changes only by `commit(saved)`; the
   * states of a reading hold the VMAs missing fewer than MISSING_READINGS times.
   */
  vmaEvents(codes, partial = new Map()) {
    const now = this.now();
    const mono = this.monotonic();
    const additions = [];
    const removals = [];
    const events = [];
    const active = {};
    const heldActive = {};
    const seen = [];
    const counted = [];
    const endedKeys = [];
    const updates = [];
    const issued = [];
    const issue = (code, item, reference) => {
      this.lastVma.set(`${code}|${item.id}`, item);
      seen.push(`${code}|${item.id}`);
      // Back after an end: its end is announced again when it leaves for good.
      const endKey = `${code}|end|${item.id}`;
      if (this.announced.has(endKey)) removals.push(endKey);
      const key = `${code}|vma|${item.id}`;
      const known = this.announced.get(key);
      if (known && printOf(known.v) === item.print) return;
      if (known) {
        const last = this.updatedAt.get(key);
        // A text that flaps: one update per UPDATE_GAP (the latest text then).
        if (last !== undefined && mono - last < UPDATE_GAP) return;
        updates.push(key);
      }
      additions.push([key, { v: versionOf(item), at: now }]);
      issued.push(`${code}|${item.id}`);
      if (!this.fresh(item.updated, reference)) return;
      events.push({
        key: SCENE_TRIGGERS.VMA_ISSUED,
        data: {
          ...this.common(code, item),
          kind: known ? VMA_KINDS.UPDATE : VMA_KINDS.NEW,
          preamble: str(item.preamble),
          text: str(item.body),
          push_message: str(item.push),
          sender: str(item.sender),
          area: str(areaText(item)),
          published: iso(item.published),
          updated: iso(item.updated),
        },
      });
    };
    for (const [code, read] of partial) {
      const reference = read.date ?? now;
      for (const item of read.items) if (!item.cancelled) issue(code, item, reference);
    }
    for (const code of codes) {
      const reading = this.readings.vma.get(code);
      const reference = reading.date ?? now;
      const ids = new Set(reading.items.map((i) => i.id));
      for (const item of reading.items) issue(code, item, reference);
      const ended = (id, reason, item) => {
        const key = `${code}|end|${id}`;
        if (this.announced.has(key)) return;
        additions.push([key, { v: reason, at: now }]);
        // Never sent (its announcement was held by /data, then it left): no
        // end without a start.
        if (this.unsent.has(`${code}|${id}`)) return;
        events.push({
          key: SCENE_TRIGGERS.VMA_ENDED,
          data: {
            ...this.common(code, item ?? { id, headline: null, web: null }),
            reason,
            ended_at: new Date(now).toISOString(),
          },
        });
      };
      const saved = this.active[code];
      // A list of VMAs in force older than EVENT_MAX_AGE (integration stopped):
      // what ended meanwhile is no longer news, and is forgotten at once.
      const before = saved && now - saved.at <= EVENT_MAX_AGE ? saved : undefined;
      const stillMissing = [];
      const endedHere = [];
      for (const id of before?.ids ?? []) {
        if (ids.has(id)) continue;
        const missingKey = `${code}|${id}`;
        const cancel = reading.cancelled.find((c) => c.id === id);
        const count = (this.missing.get(missingKey) ?? 0) + 1;
        counted.push([missingKey, count]);
        if (!cancel && count < MISSING_READINGS) {
          stillMissing.push(id);
          continue;
        }
        endedKeys.push(missingKey);
        endedHere.push(id);
        const item = cancel ?? this.lastVma.get(missingKey);
        ended(id, cancel ? END_REASONS.CANCELLED : END_REASONS.ENDED, item);
      }
      for (const cancel of reading.cancelled) {
        if (before?.ids.includes(cancel.id)) continue;
        // A cancellation of a VMA never seen in force: announced while recent.
        if (this.fresh(cancel.updated, reference)) ended(cancel.id, END_REASONS.CANCELLED, cancel);
        else if (!this.announced.has(`${code}|end|${cancel.id}`)) {
          additions.push([`${code}|end|${cancel.id}`, { v: END_REASONS.CANCELLED, at: now }]);
        }
      }
      // Missing from fewer than MISSING_READINGS readings: still in force for
      // the states too (count, last headline), as for vma_ended.
      if (stillMissing.length > 0) {
        const held = stillMissing.map(
          (id) => this.lastVma.get(`${code}|${id}`) ?? { id, headline: '', updated: null },
        );
        reading.items = [...reading.items, ...held].sort(byNewest);
      }
      active[code] = { ids: [...ids, ...stillMissing], at: now };
      heldActive[code] = { ids: [...ids, ...stillMissing, ...endedHere], at: now };
    }
    const commit = (saved) => {
      // Seen again: its count of missing readings starts over.
      for (const key of seen) this.missing.delete(key);
      // What this reading wrote is sent (or held until it is written).
      for (const key of issued) {
        if (saved) this.unsent.delete(key);
        else this.unsent.add(key);
      }
      for (const [key, count] of counted) this.missing.set(key, count);
      if (!saved) return;
      for (const key of endedKeys) {
        this.missing.delete(key);
        this.lastVma.delete(key);
        this.unsent.delete(key);
      }
      for (const key of updates) this.updatedAt.set(key, mono);
    };
    return { additions, removals, events, active, heldActive, commit };
  }

  newsEvents(codes, partial = new Map()) {
    const now = this.now();
    const additions = [];
    const events = [];
    const firsts = [];
    const lists = [
      ...codes.map((code) => {
        const reading = this.readings.news.get(code);
        return [code, reading.items, reading.date ?? now];
      }),
      ...[...partial].map(([code, read]) => [code, read.items, read.date ?? now]),
    ];
    for (const [code, items, reference] of lists) {
      const first = !this.newsFirst.has(code);
      let sent = 0;
      // Newest first: the first reading of a county announces the newest few.
      for (const item of items) {
        const key = `${code}|news|${item.id}`;
        if (this.announced.has(key)) continue;
        additions.push([key, { v: versionOf(item), at: now }]);
        if (!this.fresh(item.published ?? item.updated, reference)) continue;
        if (first && sent >= NEWS_FIRST_MAX) continue;
        sent += 1;
        events.push({
          key: SCENE_TRIGGERS.NEWS_PUBLISHED,
          data: {
            ...this.common(code, item),
            preamble: str(item.preamble),
            area: str(areaText(item)),
            national: isNational(item.areas),
            published: iso(item.published),
          },
        });
      }
      firsts.push(code);
    }
    const commit = (saved) => {
      if (saved) for (const code of firsts) this.newsFirst.add(code);
    };
    return { additions, removals: [], events, active: null, heldActive: null, commit };
  }

  // --- States and status ---------------------------------------------------------------

  /** The reading of a county when it is known (read completely and recently), else null. */
  known(kind, code) {
    const reading = this.readings[kind].get(code);
    if (!reading || reading.okAt === undefined) return null;
    if (reading.failures >= STALE_FAILURES) return null;
    const limit = Math.max(STALE_MIN, STALE_FACTOR * this.interval(kind));
    return this.monotonic() - reading.okAt <= limit ? reading : null;
  }

  wordsOf() {
    const language = this.config.language;
    return Object.fromEntries(Object.keys(WORDS).map((key) => [key, word(key, language)]));
  }

  async publishStates(watched) {
    const words = this.wordsOf();
    const states = [];
    for (const code of watched) {
      // A county never read yet publishes nothing ("unknown" comes after a failure).
      const vma = this.known('vma', code);
      const news = this.known('news', code);
      if (!this.readings.vma.has(code) && !this.readings.news.has(code)) continue;
      states.push(...countyStates(this.gladys, code, { vma, news, words }));
    }
    if (states.length === 0) return;
    await this.gladys
      .publishChangedStates(states, { heartbeat: STATE_HEARTBEAT })
      .catch((err) => this.log.warn(`States not published (${err?.name ?? 'Error'})`));
  }

  async setStatus(connected, message) {
    const key = JSON.stringify([connected, message ?? null]);
    if (key === this.lastStatus) return;
    this.lastStatus = key;
    await this.gladys
      .setConnectionStatus(connected, message)
      .catch((err) => this.log.warn(`Status not published (${err?.name ?? 'Error'})`));
  }

  statusOf(watched) {
    const notes = [];
    if (!this.loaded || this.held) notes.push(text('storeUnreadable'));
    if (this.config.droppedCounties > 0) notes.push(text('tooManyCounties', { max: MAX_COUNTIES }));
    const withNotes = (connected, main) => [
      connected,
      notes.length ? lines([main, ...notes]) : main,
    ];
    if (this.config.counties.length === 0) return withNotes(false, text('noCounty'));
    if (watched.length === 0) return withNotes(true, text('noDevice'));
    const mono = this.monotonic();
    if (this.pauseEnd !== undefined && this.pauseEnd > mono) {
      const minutes = Math.ceil((this.pauseEnd - mono) / MINUTE);
      return withNotes(false, this.pauseText(minutes));
    }
    const unknown = watched.filter((code) => !this.known('vma', code));
    if (unknown.length === 0) {
      const vmas = watched.reduce((n, code) => n + this.known('vma', code).items.length, 0);
      return withNotes(true, text('ok', { counties: watched.length, vmas }));
    }
    const failed = unknown.map((code) => this.readings.vma.get(code)).find((r) => r?.reason);
    if (!failed) return withNotes(true, text('starting'));
    // An answer received with VMAs it could not read: the server is there.
    const incomplete = unknown.map((code) => this.readings.vma.get(code)?.unreadable ?? 0);
    if (unknown.length === watched.length) {
      if (incomplete.every((n) => n > 0)) {
        return withNotes(
          true,
          text('incomplete', { count: incomplete.reduce((a, b) => a + b, 0) }),
        );
      }
      return withNotes(false, text('unreachable', { reason: failed.reason }));
    }
    return withNotes(
      true,
      text('partial', { missing: unknown.length, counties: watched.length, reason: failed.reason }),
    );
  }

  /** A 403 is a refusal (address blocked), a 429 or a 5xx a request to slow down. */
  pauseText(minutes) {
    const status = this.pause?.status ?? '?';
    return text(status === 403 ? 'refused' : 'paused', { status, minutes });
  }

  async updateStatus(watched = this.watched()) {
    const [connected, message] = this.statusOf(watched);
    await this.setStatus(connected, message);
  }

  // --- Test button and scene action ----------------------------------------------------

  /** Runs a poll only if one is due (never faster), waits for it a while, then reports. */
  async testConnection() {
    if (this.stopped) return text('starting');
    let timer;
    const late = new Promise((resolve) => {
      timer = this.timers.setTimeout(resolve, TEST_WAIT);
    });
    try {
      await Promise.race([this.runTick().catch(() => {}), late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
    const watched = new Set(this.watched());
    const out = [];
    if (this.config.counties.length === 0) out.push(text('noCounty'));
    for (const code of this.config.counties) {
      const vma = this.known('vma', code);
      const news = this.known('news', code);
      const reading = this.readings.vma.get(code);
      let state;
      if (!watched.has(code)) state = text('noDevice');
      else if (vma) {
        state = text('testKnown', {
          vmas: vma.items.length,
          news: news ? news.items.length : '?',
          minutes: Math.round((this.monotonic() - vma.okAt) / MINUTE),
        });
      } else if (reading?.reason) state = text('testUnknown', { reason: reading.reason });
      else state = text('testNotRead');
      out.push({
        en: text('testCounty', { name: COUNTIES[code], state: state.en }).en,
        fr: text('testCounty', { name: COUNTIES[code], state: state.fr }).fr,
      });
    }
    if (this.pauseEnd !== undefined && this.pauseEnd > this.monotonic()) {
      const minutes = Math.ceil((this.pauseEnd - this.monotonic()) / MINUTE);
      out.push(this.pauseText(minutes));
    }
    out.push(text('testSource'));
    return lines(out);
  }

  /** "Crisis information": the last reading of a county (no request, no event). */
  async getCrisisInfo(fields = {}) {
    const code = countyOfDevice(fields.county);
    if (!code || !this.config.counties.includes(code)) {
      throw new Error('Unknown county device: choose one of this integration');
    }
    const vma = this.known('vma', code);
    if (!vma) throw new Error('The VMAs of this county are unknown: see the integration status');
    const news = this.known('news', code);
    const language = this.config.language;
    const county = COUNTIES[code];
    const titles = vma.items.map((i) => i.headline || word('vmaUntitled', language));
    const summary =
      titles.length === 0
        ? word('summaryNone', language, { county })
        : word('summarySome', language, {
            county,
            count: titles.length,
            titles: titles.join('; '),
          });
    return {
      county_name: county,
      vma_count: vma.items.length,
      vma_headlines: cut(titles.join('\n'), LIMITS.output),
      summary: cut(summary, LIMITS.output),
      ...(news
        ? {
            news_count: news.items.length,
            news_headlines: cut(news.items.map((i) => i.headline).join('\n'), LIMITS.output),
          }
        : {}),
      source: SOURCE,
    };
  }
}
