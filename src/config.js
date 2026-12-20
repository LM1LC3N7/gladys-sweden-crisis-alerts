// -----------------------------------------------------------------------------
// The configuration the user fills (manifest `config_schema`), normalized.
// -----------------------------------------------------------------------------

import { LANGUAGES, MAX_COUNTIES, MINUTE, NEWS_INTERVAL, VMA_INTERVAL } from './constants.js';
import { isCounty } from './counties.js';

// Defaults: they MUST match the `default` values of the manifest.
export const DEFAULTS = {
  counties: [],
  include_national: true,
  language: 'en',
  vma_interval: VMA_INTERVAL.default,
  news_interval: NEWS_INTERVAL.default,
};

const number = (value, { default: fallback, min, max }) => {
  const n = value === '' || value === null || value === undefined ? Number.NaN : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

const bool = (value, fallback) => {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return fallback;
};

/** The counties chosen: the multi_select array, or a text ("01, 12" or a JSON array). */
export function parseCounties(value) {
  let list = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value);
    } catch {
      list = value.split(/[,;\s]+/);
    }
  }
  const seen = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const code = String(entry ?? '')
      .trim()
      .padStart(2, '0');
    if (isCounty(code) && !seen.includes(code)) seen.push(code);
  }
  return {
    counties: seen.slice(0, MAX_COUNTIES),
    dropped: Math.max(0, seen.length - MAX_COUNTIES),
  };
}

export function normalizeConfig(raw = {}) {
  const language = String(raw.language ?? DEFAULTS.language).toLowerCase();
  const { counties, dropped } = parseCounties(raw.counties ?? DEFAULTS.counties);
  return {
    counties,
    droppedCounties: dropped,
    includeNational: bool(raw.include_national, DEFAULTS.include_national),
    language: LANGUAGES.includes(language) ? language : DEFAULTS.language,
    vmaInterval: number(raw.vma_interval, VMA_INTERVAL) * MINUTE,
    newsInterval: number(raw.news_interval, NEWS_INTERVAL) * MINUTE,
  };
}
