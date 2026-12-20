# TODO

## Before announcing

- [ ] Test on a real Gladys 5.3+: Discovery, the four features, the three
      triggers in the scene editor (county required, filters left empty), the
      scene action in a message.
- [ ] Watch a real VMA (the API listed none on 2026-12-20): its `event`
      values, its `area` types (county, municipality?), `isTest`, how it ends
      (a "Cancel" item, a new identifier, or it just leaves the list).

## To confirm (built from the OpenAPI description, not seen live)

- [ ] **Cancellation**: a VMA whose `event` is "Cancel" (case ignored) is taken
      as cancelled. If Krisinformation ends a VMA with a new identifier ("Faran
      över"), the old one ends after two readings without it ("ended").
- [ ] **County filter**: `?counties=<code>` was seen to return the county's
      items only (not the national ones); with several codes it returned one
      county only, hence one request per county. `/news` without parameter
      returned the national items; `/vmas` without parameter is assumed the
      same. `allcounties=true` returned an unexpected subset: not used.
- [ ] An item of another answer counts for a county when its `area` names the
      county (type "County", exact name) or the whole country ("Country" or
      "Sverige"); municipality areas are only trusted through the county's
      own answer.

## Decisions

- Version 0.1.0 set by hand in package.json, the lock and the manifest
  (`docker_image` `ghcr.io/lm1lc3n7/gladys-sweden-crisis-alerts:0.1.0`).
- No `keywords` in the manifest (store rule). `countries: ["SE"]`, hence
  `gladys_version >=5.3.0`. Categories `security`, `environment` (as
  gladys-nina).
- **No logo**: the open data page and the API terms grant no right on the
  name or the logo of Krisinformation.se (a state service of Myndigheten för
  civilt försvar); the cover is a generic picture, the trademark notice is in
  the README, the docs and THIRD_PARTY_NOTICES.md. The store name ("Sweden
  crisis alerts") and the devices ("Kris <county>") carry no trademark; the
  source name stays in the attribution (status, scene variables, docs), as
  the open data page asks.
- Counties chosen in the configuration (five at most), not located from the
  houses: a point -> county lookup would need the county outlines, and the
  county answers are filtered by the server anyway.
- Official texts in Swedish only (the English versions are partial):
  the integration's own texts in English, French or Swedish.
- VMA every minute (1-15), news every 10 minutes (5-60): the API answers are
  cached 10 s by the server; the terms ask to avoid needless calls. A 403 is
  also a pause (the terms allow blocking an IP: never hammer).
- An event is announced only while its item is less than 2 hours old (server
  Date header when readable); a "VMA ended" after a restart only when the
  saved list of VMAs in force is less than 2 hours old.
- The attempt time is saved before each poll (one small write a minute with
  the default VMA interval); the VMAs in force are saved when they change or
  every 30 minutes.
- No dashboard widget in this first version (see Ideas).

## Ideas

- A dashboard widget (VMAs in force with their text).
- English texts (`language=en`) when Krisinformation publishes them.
- Houses located in their county from their coordinates.
