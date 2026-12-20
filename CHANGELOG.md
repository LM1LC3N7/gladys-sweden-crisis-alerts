# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.1] - 2026-12-20

### Added

- First version: the Swedish VMAs and crisis news of up to five counties from
  the open Krisinformation.se API v3, one device per county (VMAs in force,
  latest VMA, current news, latest news), the scene triggers "VMA issued", "VMA
  ended" and "crisis news published" (sent only once their deduplication is
  saved in `/data`), the scene action "Swedish crisis information" and a Test
  button. Unknown readings are shown as unknown, never as "no VMA". 429 and
  403 answers pause every request, a 5xx only its own request while the others
  answer (Retry-After, doubling up to 6 hours).
- After review: the reading loop goes on when the configuration is saved
  during a reading; a VMA stays counted until its end is announced (two
  readings without it); a VMA that comes back and leaves again ends again;
  VMAs with unusual identifiers, a body only, no date or a date without time
  zone (Stockholm time) are read, and an unreadable one makes the reading
  incomplete; updates follow the texts (at most one every 5 minutes); a VMA
  well read is announced even when the national request fails; the first news
  reading of a county announces the 3 newest; a 403 is shown as "access
  refused"; the Test button is "Test the connection".
- After review 2: a VMA the answer holds but the integration cannot read is
  shown as "Incomplete reading" with the connection up (not "unreachable"); a
  VMA whose announcement was held by an unwritable `/data` and that left
  meanwhile is not announced as ended; a stale "Cancel" still listed is no
  longer rewritten at every reading; the real-clock tests run slower with a
  wide upper bound (no more failures under load).

[Unreleased]: https://github.com/LM1LC3N7/gladys-sweden-crisis-alerts/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/LM1LC3N7/gladys-sweden-crisis-alerts/releases/tag/v0.1.1
