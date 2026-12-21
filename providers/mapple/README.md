# Mapple

Vega provider for [mapple.fun](https://mapple.fun) — Movies, TV, Anime & More
(TMDB-backed catalog; detail URLs `/movie/<tmdbId>`, `/tv/<tmdbId>`).

Built like Stellar: Mapple's own player servers (encrypted-session
player, VidFast/Vidlink/Videasy embeds) sit behind browser-verification
and WASM anti-bot checks a JS provider cannot pass, so:

- Catalog rows are parsed from mapple.fun's server-rendered pages
  (TMDB result objects embedded in the RSC flight payload of
  `/movie/popular`, `/tv/top-rated`, discover pages, ...).
- Detail / season / search / genre data comes from the keyless TMDB
  proxy (nflixtv.cc `/api/tmdb/*`), keyed by the same TMDB ids.
- Streams are resolved by the cross-provider fallback fleet
  (Cyneva API + NFlixTV lanes), probe-filtered.

Settings: Preferred Quality, Allowed Resolutions, Auto-subtitles,
Request Timeout (same schema as Stellar).
