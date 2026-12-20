# NFlixTV provider

Vega provider for [nflixtv.cc](https://nflixtv.cc/) ("Nflix"). The site is a
vanilla-JS SPA (hash routing) backed by a server-side TMDB proxy and a
multi-lane "Rift" player. Everything below was verified keyless (no login):

## Catalog / details (TMDB proxy)

`GET https://nflixtv.cc/api/tmdb<path>?language=en-US`

- `/trending/<all|movie|tv>/week?page=N`
- `/discover/<movie|tv>?with_genres=&sort_by=&include_adult=false&page=N`
- `/search/multi?query=&include_adult=false&page=N`
- `/<movie|tv>/<tmdbId>?append_to_response=external_ids,credits`
  (movie details carry `imdb_id`; TV needs `external_ids.imdb_id`)
- `/tv/<tmdbId>/season/<n>` → `episodes[]`

Responses are stock TMDB JSON; posters use
`https://image.tmdb.org/t/p/{w500|w780|w300}<path>`.

## Playback (lease + play lanes)

The Rift player shell (`/rift-player/player-shell.html`) resolves streams:

1. `GET /api/play-lease?id=<tmdbId>` → `{token: "<exp>.<tid>.<hash>", exp}`
   (guest-minted, no telemetry header required).
2. `GET /api/<lane>-direct/api/v1/play?id=&type=movie|tv[&season=&episode=][&title=&year=]`
   with headers `X-Nflix-Play: 1` and `X-Nflix-Lease: <token>`
   → `{sources: [{url, kind, type, quality, ...}]}`.
   On 403 `play unavailable` the site retries once with a fresh lease;
   `fetchLane` mirrors that.

Lanes used (return direct, guest-playable URLs):

- **elite** — direct MP4 files (signed shegu.net URLs, often 4K).
- **vseeboxv6** — direct HLS playlists (herewego24.com, 1080p/720p/480p).
- **tiktok-cdn** — direct MKV files (R2 URLs, 720p).
- **antova** — animation-only HLS playlists (herewego24.com anime_dub);
  errors fast with "not animation" for everything else.

Lanes deliberately skipped: `nflix` (gcdn.jsdzf.ltd) and `mint`
(hakunaymatata.com) return signed URLs that reject direct non-browser
fetches with 403/429 under every header shape tried, and the site
HLS-proxy register endpoint 404s keyless. `ultra` returns
`data:`-URI HLS playlists (absolute segment URLs on `.space` hosts),
which app players cannot be relied on to load. `bfs`, `budget`,
`watchedcx`, `lumora` error server-side; `delta` returned empty search
for tested titles.

Header shapes: lease/lane calls are retried in rounds (`std` → `bare`
→ `common`, see `playHeaders` in nf.ts) because some app HTTP stacks
drop or reject headers the fleet front checks. No `Sec-Fetch-*`
headers are sent (forbidden-header names in several fetch/XHR
implementations, and unnecessary — lanes accept plain UA+Referer).

## Subtitles

`GET https://sub.vdrk.site/v1/movie/<tmdbId>` /
`GET https://sub.vdrk.site/v1/tv/<tmdbId>/<season>/<episode>`
→ `[{label, file}]` (VTT files on cache.vdrk.site). Attached to every
stream unless the `autoSubtitles` setting is off.

## Links

- Posts: `https://nflixtv.cc/movie/<id>` / `/tv/<id>`
- Watch (meta/episodes → stream):
  `/watch/movie/<id>?title=&year=`,
  `/watch/tv/<id>/<season>/<episode>?title=&year=`
  (title/year are forwarded to the play lanes, which some lanes search by)

## Settings

Same keys as other providers in this repo: `preferredQuality`,
`allowedResolutions`, `autoSubtitles`, `requestTimeoutSecs`
(read via `providerContext.kvStore`).
