# Vumeto provider

Vega provider for [vumeto.live](https://vumeto.live) ("Anime, Movies & TV Shows").

## How it works

- **Catalog / search / detail / episodes** — vumeto.live's own keyless JSON API:
  - `GET /api/home` → `{ items }` (rows: Movies / TV Shows / Anime, kind-filtered)
  - `GET /catalog.json?v=popular-home-2` → popular lists (Popular Movies/Series/Anime)
  - `GET /api/trending?type=all&window=week` → Trending Now
  - `GET /api/title?id=<tmdbId>&type=movie|tv` → detail metadata
  - `GET /api/season?id=<tmdbId>&season=<n>` → episode list
  - `GET /api/search?q=<text>` → search results
  - Genre rows use the keyless TMDB proxy (`nflixtv.cc /api/tmdb/discover/*`),
    the same one the Stellar provider uses, since Vumeto's own lists have
    no genre filtering.
- **Streams** — the site's player origin (`player.vumeto.live`):
  1. `GET /embed/movie/<id>` or `/embed/tv/<id>/<s>/<e>` returns a shell with a
     per-title session token in `<meta name="vumeto-session">`.
  2. `GET /_player/resolve?provider=<lane>` with `X-Vumeto-Session: <token>`
     returns sources per lane: `stream-library` "Astra" (absolute
     `media.vumeto.live` HLS), `uwu` "Kumo" (signed HLS), `moviebox-0930`
     "Orion" (signed MP4), `streamm4u` "Flux" and `vidy-miami` "Vega".
  3. Relay `/media/...` links only play with same-origin `Sec-Fetch-*`
     headers, so those headers are attached to relay streams. Direct CDN
     links (`directUrl`) are preferred when present.
  4. Every stream is playability-probe-filtered (with container sniffing)
     before being returned.
- **Fallbacks** — if all Vumeto lanes fail, the cross-provider fleet
  (Cyneva API + NFlixTV lanes, TMDB-id keyed) is consulted, like in the
  other providers in this repo.

Links are TMDB-id based: detail `#/title/<kind>/<id>`, watch
`/watch/movie/<id>` and `/watch/tv/<id>/<season>/<episode>`.

Note: the site's FebBox playback needs a browser extension and the
visitor's own FebBox login; it is not used here.
