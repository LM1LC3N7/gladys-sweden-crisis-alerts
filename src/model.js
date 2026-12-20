// -----------------------------------------------------------------------------
// API answers -> VMAs and news items (pure). Every field is checked: text
// bounded and cleaned of control characters, links kept only when https,
// dates parsed strictly (unreadable = unknown, never "old" nor "now").
//
// Shapes (OpenAPI of the v3 API, recorded 2026-12-20):
//   VmaAlertResponse  { identifier, pushMessage, updated, published, headline,
//                       preamble, bodyText, area[], web, language, event,
//                       senderName, bodyLinks[], sourceID, isTest }
//   NewsResponse      { identifier, contentId, updated, published, headline,
//                       preamble, bodyText, area[], web, event, senderName, ... }
//   GeoAreaResponse   { type: "Country" | "County" | ..., description }
// No VMA was listed when this was written: the reading is tolerant (an
// identifier outside the safe pattern gets a derived one, a missing headline
// falls back on the texts, a date without offset is read in Stockholm time),
// never guessing: what stays unusable is counted, and the app then holds the
// reading as incomplete.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { MAX_AREAS, MAX_ITEMS } from './constants.js';

// Control characters other than the line feed; the line separators too.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
// A raw identifier longer than this is not one.
const RAW_ID_MAX = 1000;

/** A short, stable hexadecimal digest of a text. */
export const digest = (value, length = 16) =>
  createHash('sha256').update(String(value)).digest('hex').slice(0, length);

/**
 * The identifier of an item: as published when it fits the safe pattern,
 * otherwise "x-" and a digest of the raw text (a CAP identifier may hold
 * ",", "/" or spaces); undefined when there is none.
 */
export function idOf(raw) {
  const rawId = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw;
  if (typeof rawId !== 'string' || rawId.trim() === '' || rawId.length > RAW_ID_MAX) {
    return undefined;
  }
  return ID.test(rawId) ? rawId : `x-${digest(rawId)}`;
}

/** A clean text: control characters out, spaces folded, at most `max` characters ("…"). */
export function clean(value, max = 4000) {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return cut(text, max);
}

/** At most `max` characters, ended by "…" when cut (never in a surrogate pair). */
export function cut(text, max) {
  const chars = [...String(text ?? '')];
  if (chars.length <= max) return chars.join('');
  return `${chars
    .slice(0, max - 1)
    .join('')
    .trimEnd()}…`;
}

const STOCKHOLM = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Stockholm',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** The offset of Stockholm time from UTC (ms) at an instant. */
function stockholmOffset(ms) {
  const p = Object.fromEntries(STOCKHOLM.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const local = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return local - Math.floor(ms / 1000) * 1000;
}

/**
 * An instant from an ISO 8601 text; null when unreadable. Without an offset,
 * the time is read as Stockholm time (the publisher's), never as UTC nor
 * "now".
 */
export function instant(value) {
  if (typeof value !== 'string' || value.length > 40) return null;
  const match = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?(Z|[+-]\d{2}:\d{2})?$/.exec(
    value,
  );
  if (!match) return null;
  if (match[3]) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  const local = Date.parse(`${value}Z`);
  if (!Number.isFinite(local)) return null;
  // Twice: the offset of the instant found, not of the wall time read as UTC.
  const guess = local - stockholmOffset(local);
  return local - stockholmOffset(guess);
}

/** An https link, or null. */
export function link(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function areasOf(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_AREAS)
    .filter((a) => a && typeof a === 'object')
    .map((a) => ({ type: clean(a.type, 40), description: clean(a.description, 120) }))
    .filter((a) => a.type || a.description);
}

/** A VMA or news item, or undefined when it has no identifier or no text at all. */
export function itemOf(raw, kind) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const id = idOf(raw.identifier ?? raw.contentId);
  if (!id) return undefined;
  const headline = clean(raw.headline, 300);
  const preamble = clean(raw.preamble);
  const body = clean(raw.bodyText);
  const push = clean(raw.pushMessage, 1000);
  if (!headline && !push && !preamble && !body) return undefined;
  const event = clean(raw.event, 40);
  const areas = areasOf(raw.area);
  // The texts that matter to a reader: a change of one of them is an update
  // (a new `updated` alone is not).
  const print = digest(
    JSON.stringify([headline, preamble, body, push, areas.map((a) => a.description)]),
    12,
  );
  // `changedDate` replaces `updated` on the open data page; both are read.
  const changed = typeof raw.changedDate === 'string' ? raw.changedDate : raw.updated;
  return {
    kind,
    id,
    headline: headline || cut(push || preamble || body, 300),
    preamble,
    body,
    push,
    sender: clean(raw.senderName, 200),
    event,
    cancelled: kind === 'vma' && event.toLowerCase() === 'cancel',
    test: raw.isTest === true,
    published: instant(raw.published),
    updated: instant(raw.changedDate) ?? instant(raw.updated) ?? instant(raw.published),
    updatedText: typeof changed === 'string' ? changed.slice(0, 40) : null,
    print,
    web: link(raw.web),
    areas,
  };
}

/**
 * The items of an answer (a JSON array). Unusable entries are dropped and
 * counted; at most MAX_ITEMS kept; one entry per identifier (the latest).
 */
export function itemsOf(list, kind) {
  const items = new Map();
  let dropped = 0;
  for (const raw of list.slice(0, MAX_ITEMS)) {
    const item = itemOf(raw, kind);
    if (!item) {
      dropped += 1;
      continue;
    }
    const known = items.get(item.id);
    if (!known || (item.updated ?? 0) >= (known.updated ?? 0)) items.set(item.id, item);
  }
  return { items: [...items.values()], dropped: dropped + Math.max(0, list.length - MAX_ITEMS) };
}

/** Newest first (unknown dates last), then by identifier for a stable order. */
export function byNewest(a, b) {
  const ta = a.updated ?? -Infinity;
  const tb = b.updated ?? -Infinity;
  if (ta !== tb) return tb - ta;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The text of an area list, for a scene variable ("Stockholms län, Uppsala län"). */
export function areaText(item) {
  return cut(
    item.areas
      .map((a) => a.description)
      .filter(Boolean)
      .join(', '),
    300,
  );
}
