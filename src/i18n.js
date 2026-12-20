// -----------------------------------------------------------------------------
// Runtime texts. The status and the button answers are { en, fr } objects
// (Gladys shows the language of its interface); the states and the scene
// texts made by the integration follow the `language` of the configuration
// (en, fr or sv). The official texts (headline, body) stay as published, in
// Swedish: never rewritten nor translated.
// -----------------------------------------------------------------------------

import { SOURCE } from './constants.js';

/** Fills {name} placeholders. */
export const fill = (text, values = {}) =>
  text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));

/** Status and button texts: { en, fr }. */
export const TEXTS = {
  ok: {
    en: '{counties} county(ies) read: {vmas} VMA(s) in force. Source: {source}',
    fr: '{counties} comté(s) lu(s) : {vmas} VMA en cours. Source : {source}',
  },
  partial: {
    en: '{missing} of {counties} county(ies) unknown ({reason}). Source: {source}',
    fr: '{missing} comté(s) sur {counties} inconnu(s) ({reason}). Source : {source}',
  },
  unreachable: {
    en: 'Krisinformation.se unreachable ({reason}): the alerts are unknown',
    fr: 'Krisinformation.se injoignable ({reason}) : les alertes sont inconnues',
  },
  incomplete: {
    en: 'Incomplete reading: {count} VMA(s) unreadable in the answer, the alerts stay unknown. Source: {source}',
    fr: 'Lecture incomplète : {count} VMA illisible(s) dans la réponse, les alertes restent inconnues. Source : {source}',
  },
  paused: {
    en: 'The server asked to slow down (HTTP {status}): next attempt in {minutes} min',
    fr: 'Le serveur a demandé de ralentir (HTTP {status}) : nouvel essai dans {minutes} min',
  },
  refused: {
    en: 'Access refused by the server (HTTP {status}): next attempt in {minutes} min',
    fr: 'Accès refusé par le serveur (HTTP {status}) : nouvel essai dans {minutes} min',
  },
  noCounty: {
    en: 'Choose at least one county in the configuration',
    fr: 'Choisissez au moins un comté (län) dans la configuration',
  },
  noDevice: {
    en: 'Add the county devices from the Discovery tab',
    fr: "Ajoutez les appareils des comtés depuis l'onglet Découverte",
  },
  tooManyCounties: {
    en: 'At most {max} counties: the others are ignored',
    fr: 'Au plus {max} comtés : les autres sont ignorés',
  },
  configUnread: {
    en: 'The configuration could not be read from Gladys: trying again',
    fr: "La configuration n'a pas pu être lue depuis Gladys : nouvel essai",
  },
  storeUnreadable: {
    en: '/data unreadable: scene triggers held until it reads',
    fr: '/data illisible : déclencheurs de scène retenus en attendant',
  },
  starting: {
    en: 'Starting: first reading in progress',
    fr: 'Démarrage : première lecture en cours',
  },
  testCounty: {
    en: '{name}: {state}',
    fr: '{name} : {state}',
  },
  testKnown: {
    en: '{vmas} VMA(s) in force, {news} news item(s), read {minutes} min ago',
    fr: '{vmas} VMA en cours, {news} actualité(s), lu il y a {minutes} min',
  },
  testUnknown: {
    en: 'unknown ({reason})',
    fr: 'inconnu ({reason})',
  },
  testNotRead: {
    en: 'not read yet',
    fr: 'pas encore lu',
  },
  testSource: {
    en: 'Source: {source}. Unofficial integration, not a safety system.',
    fr: 'Source : {source}. Intégration non officielle, pas un système de sécurité.',
  },
};

/** A { en, fr } text with its placeholders filled (the source included). */
export function text(key, values = {}) {
  const entry = TEXTS[key];
  const all = { source: SOURCE, ...values };
  return { en: fill(entry.en, all), fr: fill(entry.fr, all) };
}

/** Joins { en, fr } texts line by line. */
export function lines(list) {
  return {
    en: list.map((t) => t.en).join('\n'),
    fr: list.map((t) => t.fr).join('\n'),
  };
}

/** The texts of the states and scene outputs, in the language of the configuration. */
export const WORDS = {
  noVma: { en: 'No VMA in force', fr: 'Aucun VMA en cours', sv: 'Inget aktivt VMA' },
  vmaUntitled: {
    en: 'VMA in force (headline not known)',
    fr: 'VMA en cours (titre inconnu)',
    sv: 'Aktivt VMA (rubrik okänd)',
  },
  noNews: { en: 'No current news', fr: 'Aucune actualité', sv: 'Inga aktuella nyheter' },
  unknown: {
    en: 'Unknown: no recent reading',
    fr: 'Inconnu : pas de lecture récente',
    sv: 'Okänt: ingen aktuell läsning',
  },
  summaryNone: {
    en: '{county}: no VMA in force.',
    fr: '{county} : aucun VMA en cours.',
    sv: '{county}: inget aktivt VMA.',
  },
  summarySome: {
    en: '{county}: {count} VMA(s) in force: {titles}.',
    fr: '{county} : {count} VMA en cours : {titles}.',
    sv: '{county}: {count} aktiva VMA: {titles}.',
  },
};

export const word = (key, language, values) =>
  fill(WORDS[key][language] ?? WORDS[key].en, values ?? {});

/** Feature names, in the language of the configuration. */
export const FEATURE_NAMES = {
  vma_count: { en: 'VMAs in force', fr: 'VMA en cours', sv: 'Aktiva VMA' },
  vma_headline: { en: 'Latest VMA', fr: 'Dernier VMA', sv: 'Senaste VMA' },
  news_count: { en: 'Current news', fr: 'Actualités en cours', sv: 'Aktuella nyheter' },
  news_headline: { en: 'Latest news', fr: 'Dernière actualité', sv: 'Senaste nyhet' },
};
