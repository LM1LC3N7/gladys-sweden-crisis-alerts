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
- [ ] **Cancel under another identifier** (review r1, M2): a "Cancel" item
      with its own identifier gives a "cancelled" end for it, then an "ended"
      end for the VMA it cancels two readings later (two events); a "Faran
      över" item published as a VMA would give a `vma_issued`. Not verifiable
      without a real VMA: check on the first one, then link them if needed.

## Decisions

- **Events and /data** (review r1 M8d, decided at r2): an event is published
  only after its deduplication is saved; no fallback from memory (it would
  duplicate at every restart). An unwritable `/data` means a broken container
  (full or read-only volume): the status says so ("/data unreadable: scene
  triggers held") and nothing is announced until it writes. A VMA that appears
  and leaves while `/data` is held is never announced, nor its end.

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
- **Review r1** (2026-12-20), each fix with a test and a mutant in
  `scripts/mutants.json` (54 mutants, all killed):
  - I1: `runTick()` never shares a tick of an older generation: a config save
    or a reconnection during a reading chains a new tick after it.
  - I2: 429 and 403 pause every request (aimed at the address); a 5xx pauses
    only its own request (`kind|query`, doubling, kept in `/data` as
    `pauses`) when another request of the reading answered, every request
    when none answered.
  - I3 and I6, one rule for the end: a VMA missing from fewer than
    `MISSING_READINGS` (2) complete readings stays in the states (count, last
    headline, scene action); at the 2nd, the states drop it and `vma_ended`
    leaves together. Never on an error or an incomplete reading. A VMA seen
    again after its end has its `end` key removed: it can end again. The
    hold lives in memory too, so it holds while `/data` cannot be written.
  - I4: an identifier outside the safe pattern becomes `x-` + 16 hex of its
    SHA-256 (stable, not guessed); the headline falls back on the short
    message, the preamble, then the body. A VMA still unusable (no
    identifier, no text) makes the county reading an error ("n unreadable
    VMA(s)", `log.warn`): last values, then unknown, never 0.
  - I5 and M3: the version kept is a 12-hex digest of the texts (headline,
    preamble, body, short message, areas) plus the update time as published;
    only the digest decides an update, at most one update event per VMA every
    5 minutes (monotonic, memory only: a restart may send one earlier). Dates:
    `changedDate`, then `updated`, then `published`; without offset, read as
    Europe/Stockholm. Without a readable date, a VMA is announced when first
    seen or changed (its age cannot be known; the announcement entry in
    `/data` dates the first sight): documented.
  - M1: a VMA well read in an incomplete reading (national request down, an
    unreadable sibling) is announced; never ended nor counted from it.
  - M4: a 403 keeps its global pause; the status says "access refused by the
    server (HTTP 403)".
  - M6: no trademark in any label of the manifest (Test button "Test the
    connection", neutral config links); a test walks every `label`/`title`.
  - M7: the first news reading of a county in a process announces the 3
    newest; the others are marked announced silently.
  - M8a: one monotonic read per due decision in `tick()` (refactor, no
    behaviour to test: the cadence tests cover it). M8b: `vmaEvents()`
    changes the memory only through `commit(saved)`: an end held by `/data`
    keeps its headline and link. M8c: docs. M2: To confirm above. M8d: Decisions.
- Review r2: I7 real-clock tests at x30 (VMAs) and x300 (news), low bound 0.9
  kept, high bound 3. M1 status "Incomplete reading" (connected). M2 a VMA
  never sent is never ended (`unsent`). M3 a stale "Cancel" written once. M4
  three mutants killed (instant() second pass, pause keys, untitled VMA).
  M6 (kept, wanted): a request failing durably can wait up to 6 h; its county
  stays unknown, never 0.

## Ideas

- A dashboard widget (VMAs in force with their text).
- English texts (`language=en`) when Krisinformation publishes them.
- Houses located in their county from their coordinates.

## Next patch

Next patch: r3 minors (unsent.delete test, measurePeriod lower bound test); confirm the VMA format and Cancel handling on a real VMA.
