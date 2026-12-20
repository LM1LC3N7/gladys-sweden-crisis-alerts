// -----------------------------------------------------------------------------
// Constants: identity, source, schedule, limits, manifest keys.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

// Read from package.json: the Release workflow bumps it, never this file.
export const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

// The integration's own User-Agent, on every request (never a browser's).
export const USER_AGENT = `gladys-sweden-crisis-alerts/${VERSION} (+https://github.com/LM1LC3N7/gladys-sweden-crisis-alerts)`;

// Krisinformation.se open API, version 3 (v2 was shut down in September 2026).
export const API_URL = 'https://api.krisinformation.se/v3';
// Attribution asked by the open data page ("state where the information comes from").
export const SOURCE = 'Krisinformation.se';
export const SOURCE_URL = 'https://www.krisinformation.se/';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// Poll intervals (minutes): VMAs (urgent, short) and news.
export const VMA_INTERVAL = { default: 1, min: 1, max: 15 };
export const NEWS_INTERVAL = { default: 10, min: 5, max: 60 };
// At most this many counties (each one is a request per poll and per kind).
export const MAX_COUNTIES = 5;

// Requests go one after the other, at least REQUEST_GAP apart.
export const REQUEST_GAP = SECOND;
export const REQUEST_TIMEOUT = 20 * SECOND;
// An answer is a few kB; anything above is cut before it is read whole.
export const MAX_BYTES = 1024 * 1024;
// At most this many items read from one answer, and areas per item.
export const MAX_ITEMS = 200;
export const MAX_AREAS = 50;

// After a 429, a 403 or a 5xx: what the server asks (Retry-After), at least
// PAUSE_MIN, doubling on each one in a row up to PAUSE_MAX. Kept in /data.
// A 429 or a 403 (aimed at the address) pauses every request; a 5xx pauses
// only its own request when another request of the reading succeeded.
export const PAUSE_MIN = MINUTE;
export const PAUSE_MAX = 6 * HOUR;

// A county whose reading failed this many polls in a row, or whose last
// complete reading is older than max(STALE_MIN, STALE_FACTOR x interval), is
// shown as unknown (never "no alert").
export const STALE_FAILURES = 3;
export const STALE_MIN = 5 * MINUTE;
export const STALE_FACTOR = 3;

// A VMA missing from this many complete readings in a row (without a
// cancellation to explain it) has ended. One is not enough: a list served
// empty once must not end and re-announce it.
export const MISSING_READINGS = 2;
// A VMA or a news item first seen when older than this is not announced: it
// is no longer news (integration stopped, county added late).
export const EVENT_MAX_AGE = 2 * HOUR;
// Two "update" events of one VMA at least this far apart (a text that flaps).
export const UPDATE_GAP = 5 * MINUTE;
// The first news reading of a county (start, county added) announces at most
// this many items, the newest: never a burst of a dozen events.
export const NEWS_FIRST_MAX = 3;
// Announcements remembered in /data: pruned after this long, bounded in number.
export const ANNOUNCED_TTL = 14 * DAY;
export const ANNOUNCED_MAX = 5000;

// States re-sent unchanged after this long, so a calm value stays dated.
export const STATE_HEARTBEAT = HOUR;

// getConfig() that failed: retried, doubling.
export const CONFIG_RETRY_MIN = 10 * SECOND;
export const CONFIG_RETRY_MAX = 10 * MINUTE;
// /data unreadable: read again on its own timer; a start waits for it at most STORE_WAIT.
export const STORE_RETRY = 10 * SECOND;
export const STORE_WAIT = 5 * SECOND;

// Text bounds: Gladys text states, scene event strings (1000 at most).
export const LIMITS = { state: 200, event: 1000, output: 4000 };

// Manifest keys (forever: stored in user scenes).
export const ACTIONS = { TEST: 'test_connection' };
export const SCENE_TRIGGERS = {
  VMA_ISSUED: 'vma_issued',
  VMA_ENDED: 'vma_ended',
  NEWS_PUBLISHED: 'news_published',
};
export const SCENE_ACTIONS = { GET: 'get_crisis_info' };
// Values of the `kind` of vma_issued and the `reason` of vma_ended (forever).
export const VMA_KINDS = { NEW: 'new', UPDATE: 'update' };
export const END_REASONS = { CANCELLED: 'cancelled', ENDED: 'ended' };

export const LANGUAGES = ['en', 'fr', 'sv'];
