# Kinora (vega provider)

Catalog/meta/search: the site's own keyless JSON API at
`https://kinora.lol/api/*` (`/api/browse`, `/api/search`, `/api/title`,
`/api/season`, `/api/genres`).

Streams: Kinora's player embeds third-party servers (server list in
`/static/servers.json`); its "Astra" server is vidy.st, which resolves
against `https://api.wecollege.net` — the same backend/cipher as the
RacZ/1Flow providers (`/seed` + `/<city>/sources`, custom stream cipher
ported in `kn.ts`). Cities are tried in pairs (Miami/Boise first) and
playback stops at the first city pair that yields sources.

Detail/watch links use the site's canonical forms:
`/title/{movie|tv}/<tmdbId>` and `/watch/tv/<tmdbId>/<season>/<episode>`
(episode links emitted by this provider append `?season=&episode=`).
