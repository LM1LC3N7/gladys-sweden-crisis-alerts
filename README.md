# gladys-sweden-crisis-alerts

Unofficial [Gladys Assistant](https://gladysassistant.com) integration: the
Swedish **VMAs** (Viktigt meddelande till allmänheten, important public
announcements) and the **crisis news** of up to five counties (län), read from
the open Krisinformation.se API (no account, no key). One device per county
(VMAs in force, latest VMA, current news, latest news), scene triggers "VMA
issued", "VMA ended" and "crisis news published", and a scene action. Read-only:
nothing is ever controlled. This is **not a safety system**. It has never been
tested with a real Gladys during a real VMA: see the documentation.

- Documentation: [English](docs/en.md), [français](docs/fr.md).
- Source: Krisinformation.se (open API v3, `api.krisinformation.se/v3`),
  operated by the Swedish Agency for Civil Defence (Myndigheten för civilt
  försvar). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Requires Gladys 5.3.0 or later (`countries`).

## Development

```bash
npm install
npm test                          # node --test
npm run lint
npm run format:check
memcap node scripts/mutants.mjs   # mutation check, one mutant at a time
node scripts/cover.mjs cover.png  # the store cover (no logo)
```

The release (version, image, GitHub Release) is made by the Release workflow
of the template. Licensed under the Apache License 2.0 ([LICENSE](LICENSE)).

Krisinformation.se is a service of the Swedish Agency for Civil Defence
(Myndigheten för civilt försvar). Its name and logo belong to it. This
integration is unofficial and is not affiliated with, endorsed or sponsored by
Krisinformation.se or the Swedish Agency for Civil Defence.
