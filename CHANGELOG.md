# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

### Added

- First version: the Swedish VMAs and crisis news of up to five counties from
  the open Krisinformation.se API v3, one device per county (VMAs in force,
  latest VMA, current news, latest news), the scene triggers "VMA issued", "VMA
  ended" and "crisis news published" (sent only once their deduplication is
  saved in `/data`), the scene action "Swedish crisis information" and a Test
  button. Unknown readings are shown as unknown, never as "no VMA". 429, 403
  and 5xx answers pause the requests (Retry-After, doubling up to 6 hours).

[Unreleased]: https://github.com/LM1LC3N7/gladys-sweden-crisis-alerts/commits/main
