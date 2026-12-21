# Kaizoku

Vega provider for [kaizoku.site](https://kaizoku.site) — anime, movies & TV
shows online. Anime is AniList/MAL-backed (catalog "itasha"); movies/TV are
TMDB-backed. Detail URLs: `/anime/<slug>`, `/movie/<tmdbId>`, `/show/<tmdbId>`.

Everything runs on the site's keyless JSON API (`api.kaizoku.site`) — no
account or API key needed:

- **Catalog/search/genres:** `/api/catalog/<trending|popular|top-rated|airing|...>?kind=&page=`,
  `/api/catalog/discover`, `/api/catalog/search`
- **Meta:** `/api/catalog/<kind>/<id>` (anime id = slug)
- **Episodes:** `/api/catalog/tv/<id>/season/<n>` (TV),
  `/api/streams/anime/episodes/<slug>` (anime)
- **Streams:** `POST /api/streams/movies/sources/<tmdbId>/resolve`
  (`{play:<uuid>, type, season?, episode?}`, fresh play id per attempt) and
  `POST /api/streams/anime/sources/<slug>/resolve` (`{episode, audio}`).
  Returned URLs are proxied with upstream headers embedded in the proxy
  token, so they play as-is; primary streams are probe-filtered.

Settings: Preferred Quality, Allowed Resolutions, Auto-subtitles,
Request Timeout (same schema as Stellar).
