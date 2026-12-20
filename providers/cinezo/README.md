# Cinezo — Vega Provider

Provider for [cinezo.st](https://www.cinezo.st): browse, search, episode
lists and streams for TMDB-catalogued movies and TV shows, using the same
sources as the site's own player (`player.cinezo.live`).

## How it works

| File | What it does |
| --- | --- |
| `catalog.ts` | Trending Movies/TV, Top 10, Animation, K-Drama, Action rows + 15 genres (TMDB genre ids, movie+TV merged). |
| `posts.ts` | Calls the site's JSON APIs: `/api/discover`, `/api/trending`, `/api/search?q=&type=all`. |
| `meta.ts` | Parses the server-rendered detail page: title, synopsis (meta description), poster (embedded TMDB JSON), genre chips, cast thumbnails, rating, IMDb id, seasons. |
| `episodes.ts` | Episode counts per season from the embedded TMDB season data (`season_number`/`episode_count` sequences in the RSC payload). |
| `stream.ts` | Resolves the player's six sources in parallel (below). |
| `settings.ts` | Preferred quality, allowed resolutions, subtitles toggle, request timeout. |
| `cz.ts` | Shared helpers: site API calls, detail-link parsing, embedded-JSON extraction, player source URL builders. |

## Streams

Mirrors the player bundle's source logic — every source is attempted and
failures are skipped, identical URLs deduplicated:

- **Jennifer 4K** — `punkflix.net/<id>.json`: signed HLS playlist (primary),
  remux direct file (MKV, preferred for downloads), subtitles, resolution.
- **Zendaya** — flikhub/yenime JSON proxy: DASH (`.mpd`) via yenime manifest proxy.
- **Anne** — `q.vidgold.vip/pk/.../index.m3u8`, only kept when the body is
  really a `#EXTM3U` playlist (the player's own check; availability varies by network).
- **Scarlet** — per-quality MP4 files (`source.qualities`).
- **Berlin / Sadie (Hindi)** — same JSON proxy family; often resolves to the
  Zendaya URL server-side, in which case dedupe collapses it.

All source requests and returned stream URLs carry
`Origin`/`Referer: https://player.cinezo.live` plus a browser User-Agent —
the punkflix/yenime CDNs 403 requests without them (and 403 some stock
provider UAs; see `BROWSER_UA` in `cz.ts`).

Streaming order: Jennifer HLS → Zendaya → Anne → Scarlet → Berlin/Sadie.
Downloads: direct files first (best quality first — Quick Download uses
server #1), adaptive last. Preferred-quality setting moves its bucket first
either way.

## Limitations

- Episode titles are numbers only (`Episode 3`); the site itself fetches
  episode titles client-side, they are not in the server-rendered page.
- Search returns the site API's single result page (~10–20 items).
- Source availability varies by country/network (Anne and Scarlet in
  particular). Jennifer and Zendaya are the reliable fallbacks.
- Quality labels are standard buckets (360–2160); Jennifer's
  `3840x1600` master is labelled `2160`.

## Test

```sh
npm install
npm run build
npm run test:provider -- cinezo getPosts --rebuild
npm run test:provider -- cinezo getMeta --rebuild
npm run test:provider -- cinezo getStream --rebuild
npm test -- cinezo
```
