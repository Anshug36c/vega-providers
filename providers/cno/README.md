# Cno.to provider

Catalog: cno.to's own keyless `/api/*` JSON (home hero, browse with
sort/genre filters, search, movie/tv details, seasons, episodes).

Playback: the detail payloads carry the site's own HLS lanes
(`kind:"hls"`, `/api/s/<family>/movie/<id>?v=3` for movies,
`/api/s/<family>/tv/<id>/<s>/<e>` for episodes — Server 21 for most
titles, Servers 18/19/22 for anime). Each lane is a master playlist;
variants are expanded into per-quality streams (variant hosts rotate
per title). Lanes play keyless — the browser's signed `g=` token is
not required. Embed sources and the a.111477.xyz download folders
(Cloudflare-walled) are not used.

If no HLS lane exists for a title, the shared fallback fleet
(Cyneva API + NFlixTV lanes) covers playback, probe-filtered like
the other providers in this repo.
