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
// -----------------------------------------------------------------------------

import { MAX_AREAS, MAX_ITEMS } from './constants.js';

// Control characters other than the line feed; the line separators too.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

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

/** An instant from an ISO 8601 text with its offset; null when unreadable. */
export function instant(value) {
  if (typeof value !== 'string' || value.length > 40) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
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

/** A VMA or news item, or undefined when it has no usable identifier or headline. */
export function itemOf(raw, kind) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rawId = raw.identifier ?? raw.contentId;
  const id = typeof rawId === 'number' && Number.isSafeInteger(rawId) ? String(rawId) : rawId;
  if (typeof id !== 'string' || !ID.test(id)) return undefined;
  const headline = clean(raw.headline, 300);
  const preamble = clean(raw.preamble);
  const body = clean(raw.bodyText);
  const push = clean(raw.pushMessage, 1000);
  if (!headline && !push && !preamble) return undefined;
  const event = clean(raw.event, 40);
  return {
    kind,
    id,
    headline: headline || cut(push || preamble, 300),
    preamble,
    body,
    push,
    sender: clean(raw.senderName, 200),
    event,
    cancelled: kind === 'vma' && event.toLowerCase() === 'cancel',
    test: raw.isTest === true,
    published: instant(raw.published),
    updated: instant(raw.updated) ?? instant(raw.published),
    updatedText: typeof raw.updated === 'string' ? raw.updated.slice(0, 40) : null,
    web: link(raw.web),
    areas: areasOf(raw.area),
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
