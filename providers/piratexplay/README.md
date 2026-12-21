# PirateXPlay

Vega provider for [piratexplay.cc](https://piratexplay.cc) — movies, TV
series & anime (WordPress frontend; detail URLs `/movies/<slug>-<year>-<tmdbId>`,
`/series/<slug>-season-<n>-<tmdbId>`).

The site's own players are a third-party embed zoo (ravok.buzz via its
iframe proxy, rubystm, abyssplayer, vidmoly, voe, ...) and its first-party
`/public/player` links returned 410 — not resolvable from a JS provider
runtime. So, like Stellar/Mapple:

- Catalog rows are scraped from piratexplay.cc's server-rendered
  WordPress archive pages (`/category/movie`, `/genre/action`,
  `/language/hindi`, `/ott/netflix`, ...; 36 cards/page, paginated).
- Detail / season data comes from the keyless TMDB proxy
  (nflixtv.cc `/api/tmdb/*`), keyed by the TMDB ids in the site's
  detail slugs. Search uses the site's own `/?s=` results.
- Streams are resolved by the cross-provider fallback fleet
  (Cyneva API + NFlixTV lanes), probe-filtered, with validated
  subtitle tracks.

Settings: Preferred Quality, Allowed Resolutions, Auto-subtitles,
Request Timeout (same schema as Stellar).
