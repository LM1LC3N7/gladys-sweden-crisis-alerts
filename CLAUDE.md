# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration** of type `device`: a Node.js service
(Node 22+, ESM, no build step) in its own sandboxed Docker container, talking to
Gladys through `@gladysassistant/integration-sdk`. It reads the open
**Krisinformation.se API v3** (no key) and turns the VMAs (important public
announcements) and crisis news of the counties chosen into one device per
county, three scene triggers and a scene action. Unofficial: not affiliated
with Krisinformation.se nor Myndigheten för civilt försvar. Read-only.

## Commands

```bash
npm install
npm test                                  # node --test (60 s per test at most)
node --test test/app.test.js              # one file
npm run lint && npm run format:check      # as the CI
npm run audit                             # npm audit --omit=dev
memcap node scripts/mutants.mjs [i,j]     # mutation check of the guards
node scripts/cover.mjs cover.png          # the store cover (no logo)
```

## Architecture

```
index.js          SDK wiring only (src/handlers.js, registered before connect())
src/app.js        CrisisApp: config, /data, the loop (VMAs, news), readings,
                  scene events and their deduplication, states, status, Test
                  button, scene action
src/http.js       the only network access (User-Agent, deadline, size bound)
src/model.js      answers -> items (pure, strict, bounded)
src/counties.js   the 21 counties (codes forever), area matching (pure)
src/devices.js    devices, feature keys, states (pure)
src/store.js      /data file (atomic writes, unreadable != empty)
src/config.js     config_schema normalized
src/i18n.js       runtime texts (status en/fr; states en/fr/sv)
src/constants.js  endpoints, intervals, bounds, manifest keys
scripts/          cover.mjs, mutants.mjs + mutants.json (not in the image)
test/helpers/     fake clock, scripted network, synthetic VMA/news builders
```

## Rules

- **Not a safety system**, and said so in the docs, the config intro and the
  Test button. Never word a feature as a protection.
- **Unknown is never "no alert"**: a county is read only when its own answer
  and the national one (when kept) both succeeded; otherwise its last values
  stay, then "unknown" (text only, never a count of 0). An HTML page, an object
  or an empty body is an error, never an empty list; an unreadable VMA makes
  the reading incomplete. A VMA well read in an incomplete reading is still
  announced (never ended, never counted from it).
- **One rule for the end of a VMA**: missing from `MISSING_READINGS` complete
  readings (or cancelled); until then it stays in the states too. The memory
  of `vmaEvents()` changes only through its `commit(saved)`.
- **Events after their deduplication is saved**: `apply()` saves the
  announcements to `/data` first; not saved (unreadable, slow, failing) =
  nothing sent, tried again at the next reading. Items older than 2 hours
  (server `Date` header) are counted, never announced.
- **Clocks**: monotonic for every wait and decision; wall only for `/data`
  and the age of items. A date in the future in `/data` is invalid.
- **Politeness**: one request at a time, `REQUEST_GAP` apart; never faster
  than the intervals (Test button, device created, restart: attempt time in
  `/data` before the reading); 429/403 pause everything, a 5xx its own request
  only (everything when no request answered), kept in `/data`.
- **Texts unchanged**: official texts as published (Swedish), cleaned of
  control characters and cut with "…" to Gladys' limits, the link kept.
- **Keys are forever**: manifest keys (`src/constants.js`), feature keys,
  county codes, `kind` and `reason` values, external ids `county:<code>`.
- **No trademark as a display name**: store name and device names stay
  neutral; the source "Krisinformation.se" is named in the attribution only.
  No logo.
- **Versions belong to the Release workflow**; never pinned in the code or the
  tests (read from package.json).
- **Changelog**: every user-visible change adds a line under `## [Unreleased]`.
- **Tests never touch the network**; answers are synthetic (never real answers
  redistributed). Comments explain why, in English.

## CI and pushes

- Group the commits and push at most once a day: the Actions quota is limited.
