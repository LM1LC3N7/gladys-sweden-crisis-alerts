# Third-party notices

## Krisinformation.se open API (data source)

- Source: Krisinformation.se, open API v3, `https://api.krisinformation.se/v3`,
  described by `https://www.krisinformation.se/swagger/v3/swagger.json`.
- Provider: Myndigheten för civilt försvar (Swedish Agency for Civil Defence).
- Terms: the open data page
  (`https://www.krisinformation.se/om-krisinformation.se/oppen-data/`) opens
  the API to "authorities, companies and private persons" building their own
  applications and asks them to state where the information comes from; the
  terms of use of the API (PDF of 2026-12-17) provide it as is, without
  guarantee, may limit or block traffic that endangers it, recommend avoiding
  needless calls and caching, and leave images and maps under their own
  rights. Read on 2026-12-20.
- What the integration does with it: reads the VMAs and news items, shows
  their texts unchanged and names "Krisinformation.se" as the source in its
  status, its scene variables and its documentation. It never reads nor shows
  the images or maps of the API. No answer of the API is stored in this
  repository: the test data are synthetic.

Krisinformation.se and its logo belong to Myndigheten för civilt försvar. No
logo is used (no right to use it is granted). This integration is unofficial
and is not affiliated with, endorsed or sponsored by Krisinformation.se or
Myndigheten för civilt försvar.

## Runtime dependency

- `@gladysassistant/integration-sdk` (Apache-2.0), and its own dependencies
  (`ws`, MIT). See their `LICENSE` files in `node_modules`.

## Code

No third-party code is copied in this repository. The county codes and names
are the official Swedish county codes (facts).
