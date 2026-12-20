# Racz — Vega provider

Provider for [racz.to](https://www.racz.to): movies & TV via TMDB (keyless
proxy at `db.wecollege.net/3`), anime via `anime.vidy.st`, and streams from
the site's own city providers on `api.wecollege.net` (Miami, Boise, ...),
decrypted with the site's seed + custom cipher (see `rz.ts`).

## Files

- `rz.ts` — shared helpers: TMDB/anime API clients, the stream-API
  seed/decrypt implementation, post/link builders.
- `catalog.ts` — home rows + genre filters.
- `posts.ts` — catalog rows and merged movie/TV/anime search.
- `meta.ts` — detail info; TV seasons become episode lists, anime info
  comes from the vidy.st catalog.
- `episodes.ts` — TV season episodes (TMDB) and anime episode lists
  (vidy.st, links carry the episode id for the stream call).
- `stream.ts` — city-provider streams for movies/TV (seed + decrypt,
  tried in provider order), anikoto sources for anime.
- `settings.ts` — quality/subtitle preferences (same shape as the other
  providers in this repo).

## Notes

- The stream API requires full browser headers (Origin/Referer/sec-ch-ua/
  Sec-Fetch-*); `rz.ts` sends them. Returned stream URLs need a
  `Referer: https://www.racz.to/` header, set on every `Stream`.
- Anime streams are fetched with `dub=false` (SUB first in the returned
  list; DUB entries are tagged accordingly).
