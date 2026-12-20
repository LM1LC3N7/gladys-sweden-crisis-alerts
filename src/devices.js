// -----------------------------------------------------------------------------
// The Gladys devices and their states (pure). One device per county chosen.
//
// External ids (forever): ext:<selector>:county:<code>, the features
// <device>:<key> with the keys of FEATURES. The display name never carries a
// trademark: "Kris <county>".
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as C,
  DEVICE_FEATURE_TYPES as T,
} from '@gladysassistant/integration-sdk';
import { LIMITS } from './constants.js';
import { COUNTIES, isCounty } from './counties.js';
import { FEATURE_NAMES } from './i18n.js';
import { cut } from './model.js';

export const FEATURES = {
  VMA_COUNT: 'vma_count',
  VMA_HEADLINE: 'vma_headline',
  NEWS_COUNT: 'news_count',
  NEWS_HEADLINE: 'news_headline',
};

export const idsOf = (gladys, code) => gladys.externalIds('county', code);

/** The county code of a device external id of this integration, or undefined. */
export function countyOfDevice(externalId) {
  const match = /:county:(\d{2})$/.exec(String(externalId ?? ''));
  return match && isCounty(match[1]) ? match[1] : undefined;
}

export const deviceName = (code) => `Kris ${COUNTIES[code]}`;

const feature = (ids, key, language, category, type, extra = {}) => ({
  name: FEATURE_NAMES[key][language] ?? FEATURE_NAMES[key].en,
  external_id: ids.feature(key),
  category,
  type,
  read_only: true,
  has_feedback: false,
  keep_history: true,
  ...extra,
});

export function buildDevice(gladys, code, language = 'en') {
  const ids = idsOf(gladys, code);
  const text = { min: 0, max: 0, keep_history: false };
  return {
    name: deviceName(code),
    external_id: ids.device,
    features: [
      feature(ids, FEATURES.VMA_COUNT, language, C.COUNTER_SENSOR, T.SENSOR.INTEGER, {
        min: 0,
        max: 200,
      }),
      feature(ids, FEATURES.VMA_HEADLINE, language, C.TEXT, T.TEXT.TEXT, text),
      feature(ids, FEATURES.NEWS_COUNT, language, C.COUNTER_SENSOR, T.SENSOR.INTEGER, {
        min: 0,
        max: 200,
      }),
      feature(ids, FEATURES.NEWS_HEADLINE, language, C.TEXT, T.TEXT.TEXT, text),
    ],
    params: [
      { name: 'county_code', value: code },
      { name: 'county', value: COUNTIES[code] },
    ],
  };
}

const textState = (id, value) => ({
  device_feature_external_id: id,
  text: cut(value, LIMITS.state),
});
const numberState = (id, value) => ({ device_feature_external_id: id, state: value });

/**
 * The states of a county. `vma` / `news` are { items } when known, null when
 * unknown: an unknown part publishes only its text ("unknown"), never a
 * count (0 would read "no alert").
 */
export function countyStates(gladys, code, { vma, news, words }) {
  const ids = idsOf(gladys, code);
  const states = [];
  if (vma) {
    states.push(numberState(ids.feature(FEATURES.VMA_COUNT), vma.items.length));
    states.push(
      textState(
        ids.feature(FEATURES.VMA_HEADLINE),
        vma.items.length === 0 ? words.noVma : vma.items[0].headline || words.vmaUntitled,
      ),
    );
  } else {
    states.push(textState(ids.feature(FEATURES.VMA_HEADLINE), words.unknown));
  }
  if (news) {
    states.push(numberState(ids.feature(FEATURES.NEWS_COUNT), news.items.length));
    states.push(
      textState(ids.feature(FEATURES.NEWS_HEADLINE), news.items[0]?.headline || words.noNews),
    );
  } else {
    states.push(textState(ids.feature(FEATURES.NEWS_HEADLINE), words.unknown));
  }
  return states;
}
