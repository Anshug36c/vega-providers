# Aniyan (aniyan.to)

Vega provider for the anime catalog at [aniyan.to](https://aniyan.to/).

## What it uses

- **Catalog / home rows** — `GET /data/home` (lists: spotlight, latest
  episodes, trending, top day/week/month, updated sub/dub, new added,
  new release, just completed) resolved to cards; unknown ids are filled
  in via `GET /data/cards?ids=...`.
- **Browse & genres** — `GET /data/browse?page=N` and
  `GET /data/browse?genre=<slug>&page=N` (21 per page).
- **Search** — `GET /data/browse?view=search&keyword=<q>&page=N`, with
  `GET /data/suggest?q=<q>` as a first-page fallback.
- **Details / episodes** — `GET /data/anime?slug=<slug>`; the `chapters`
  array becomes the episode list.
- **Streams** — `GET /data/servers?chapter=<id>` returns megaplay.buzz
  embed links (Vidstream-2 / HD-2, sub & dub). Each embed page's
  `data-id` feeds `GET https://megaplay.buzz/stream/getSources?...`,
  whose `enc` payload is AES-256-CBC encrypted JSON holding the master
  `.m3u8` URL. The provider decrypts it (pure-JS AES) and appends the
  `?t=sub|dub` marker plus the HMAC-SHA256 CDN token the player mints,
  mirroring megaplay's own player logic. Subtitle tracks and
  intro/outro skip ranges come from the same `getSources` response.

No API key or account is required — everything is keyless.

## Files

| File | Role |
| --- | --- |
| `an.ts` | Shared helpers: `/data/*` client, link parsing, megaplay resolution, pure-JS AES-256-CBC + SHA-256/HMAC |
| `catalog.ts` | Home rows + genre filters |
| `posts.ts` | `getPosts` / `getSearchPosts` |
| `meta.ts` | `getMeta` |
| `episodes.ts` | `getEpisodes` (from `chapters`) |
| `stream.ts` | `getStream` (servers → megaplay → signed HLS) |
| `settings.ts` | Auto-subtitles toggle + request timeout |
