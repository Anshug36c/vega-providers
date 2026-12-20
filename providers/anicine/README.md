# AniCine — Vega Provider

Provider for [anicine.live](https://anicine.live): browse, search, episode
lists and streams for TMDB-catalogued movies/TV plus Shikimori-sourced
anime. AniCine is a sister site of Cinezo/ArrowTV but runs a different
frontend/backend and has no `/api/discover` — it exposes proxy APIs instead.

## How it works

| File | What it does |
| --- | --- |
| `catalog.ts` | Trending/Top Rated/Popular Movies & TV (TMDB proxy), Trending + Airing Anime (`/api/home`), 15 genres (TMDB genre ids, movie+TV merged). |
| `posts.ts` | AniCine JSON APIs: `/api/tmdb?path=...` (transparent TMDB proxy), `/api/home` sections, `/api/myanimelist?path=anime&q=...` for anime search. Search merges TMDB multi-results with anime results. |
| `meta.ts` | Movie/TV details from the TMDB proxy (`/movie/<id>`, `/tv/<id>` + credits + external_ids for IMDb id and seasons). Anime from the MAL proxy matched by Shikimori id, falling back to the public Shikimori API (`shikimori.io/api/animes/<id>`). |
| `episodes.ts` | Episode counts from TMDB season data (TV) or the anime entry's aired count. Episode links keep AniCine's `/watch/...` URLs with `?season=&episode=` / `?ep=` params. |
| `stream.ts` | Resolves the sister-site player sources (below). |
| `settings.ts` | Preferred quality, allowed resolutions, subtitles toggle, request timeout. |
| `ani.ts` | Shared helpers: proxy API calls, AniCine watch-link parsing/building, player source URL builders. |

## Streams

AniCine's own player (`/api/player`) resolves to vidsrc embeds whose
backend is protected by an interactive Cloudflare Turnstile gate — that
cannot be solved by a provider, so streams reuse the same player
ecosystem as Cinezo/ArrowTV (`player.cinezo.live` sources), keyed by the
same TMDB ids AniCine itself uses for movies/TV:

- **Jennifer 4K** — `punkflix.net/<id>.json`: signed HLS playlist (primary),
  remux direct file (MKV, preferred for downloads), subtitles, resolution.
- **Zendaya** — flikhub/yenime JSON proxy: DASH (`.mpd`) via yenime manifest proxy.
- **Anne** — `q.vidgold.vip/pk/.../index.m3u8`, only kept when the body is
  really a `#EXTM3U` playlist (the player's own check; availability varies by network).
- **Scarlet** — per-quality MP4 files (`source.qualities`).
- **Berlin / Sadie (Hindi)** — same JSON proxy family; often resolves to the
  Zendaya URL server-side, in which case dedupe collapses it.

Anime links carry Shikimori ids; the stream step maps the title to its
TMDB entry (genre-16 TV search, exact title match) and resolves episodes
as season 1 with AniCine's absolute episode numbering, which matches
TMDB for most single-season anime.

All source requests and returned stream URLs carry
`Origin`/`Referer: https://player.cinezo.live` plus a browser User-Agent —
the punkflix/yenime CDNs 403 requests without them.

Streaming order: Jennifer HLS → Zendaya → Anne → Scarlet → Berlin/Sadie.
Downloads: direct files first (best quality first — Quick Download uses
server #1), adaptive last. Preferred-quality setting moves its bucket first
either way.

## Limitations

- AniCine's own vidsrc player is Turnstile-gated, so streams come from the
  sister-site player sources instead; anime titles without an exact TMDB
  title match (or whose TMDB season structure differs, e.g. very long
  runners) may return no servers.
- Episode titles are numbers only (`Episode 3`).
- Anime synopses come from Shikimori (often Russian, exactly as AniCine
  shows them); anime cast is not populated by AniCine's APIs.
- TMDB has no TV genres for Horror/Thriller, so those genre rows contain
  movies only.
- Quality labels are standard buckets (360–2160); Jennifer's
  `3840x1600` master is labelled `2160`.

## Test

```sh
npm install
npm run build
npm run test:provider -- anicine getPosts --rebuild
npm run test:provider -- anicine getMeta --rebuild
npm run test:provider -- anicine getStream --rebuild
npm test -- anicine
```
