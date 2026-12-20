# 1Flow (vega provider)

Catalog/meta/search: keyless TMDB proxy at `https://db.1flow.st`
(`Referer: https://www.1flow.st/`).

Streams: 1Flow's "Main 1" player embed is vidy.st, which resolves sources
against `https://api.wecollege.net` — the same backend/cipher as the RacZ
provider (`/seed` + `/<city>/sources`, custom stream cipher ported in
`fl.ts`). Cities are tried in pairs (Miami/Boise first) and playback stops
at the first city pair that yields sources.

Detail/watch links use the site's canonical form:
`/play?id=<tmdbId>&type=movie` / `&type=tv&season=<n>&episode=<n>`.
