// -----------------------------------------------------------------------------
// The 21 Swedish counties (län): official two-digit codes and names, as the
// API names them in `area[].description`. Codes are forever (external ids).
// -----------------------------------------------------------------------------

export const COUNTIES = {
  '01': 'Stockholms län',
  '03': 'Uppsala län',
  '04': 'Södermanlands län',
  '05': 'Östergötlands län',
  '06': 'Jönköpings län',
  '07': 'Kronobergs län',
  '08': 'Kalmar län',
  '09': 'Gotlands län',
  10: 'Blekinge län',
  12: 'Skåne län',
  13: 'Hallands län',
  14: 'Västra Götalands län',
  17: 'Värmlands län',
  18: 'Örebro län',
  19: 'Västmanlands län',
  20: 'Dalarnas län',
  21: 'Gävleborgs län',
  22: 'Västernorrlands län',
  23: 'Jämtlands län',
  24: 'Västerbottens län',
  25: 'Norrbottens län',
};

export const COUNTY_CODES = Object.keys(COUNTIES).sort();

export const isCounty = (code) => typeof code === 'string' && Object.hasOwn(COUNTIES, code);

const fold = (text) =>
  String(text ?? '')
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('sv');

/** The county code an area description names ("Stockholms län"), or undefined. */
export function countyOfName(name) {
  const wanted = fold(name);
  return COUNTY_CODES.find((code) => fold(COUNTIES[code]) === wanted);
}

/** True when the area list covers the whole country ("Country" or "Sverige"). */
export function isNational(areas) {
  return areas.some((a) => fold(a.type) === 'country' || fold(a.description) === 'sverige');
}

/** The county codes an area list names explicitly (type "County"). */
export function countiesOf(areas) {
  const codes = new Set();
  for (const area of areas) {
    if (fold(area.type) !== 'county') continue;
    const code = countyOfName(area.description);
    if (code) codes.add(code);
  }
  return codes;
}
