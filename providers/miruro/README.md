# Miruro (miruro.to)

Vega provider for the anime catalog at [miruro.to](https://miruro.to/).

## What it uses

Miruro's SPA is backed by two keyless services:

- **Catalog / search / details** — the public AniList GraphQL API
  (`https://graphql.anilist.co`): trending/popular/top-rated/recent/
  movies rows, genre browse, search, and full metadata.
- **Episodes / streams** — Miruro's own "secure pipe":
  `GET {mirror}/api/secure/pipe?e=<base64url(JSON envelope)>` where the
  envelope is `{path, method:"GET", query, body:null, version:"0.1.0"}`
  and the response is `base64url(gzip(JSON))`. Mirrors tried in order:
  `www.miruro.to`, `www.miruro.tv`, `www.miruro.bz`, `www.miruro.ru`.

Episode lists come from `episodes?anilistId=...` (per-provider
kiwi/hop/telli/... and audio category sub/ssub/dub, merged into one
list by episode number). Stream sources come from
`sources?episodeId=<base64url(raw episode id)>&provider=...&category=...&anilistId=...`
returning direct HLS URLs plus subtitle tracks and intro/outro ranges.

The pipe is Cloudflare-gated for datacenter IPs, so it cannot be
exercised from a sandboxed/server network — from a normal device
connection it answers like any other browser API call (the gzip
response is decoded with a pure-JS inflate implementation).

No API key or account is required.

## Files

| File | Role |
| --- | --- |
| `mr.ts` | Shared helpers: AniList GraphQL client, secure-pipe client, pure-JS gzip/inflate, link parsing |
| `catalog.ts` | Home rows + genre filters |
| `posts.ts` | `getPosts` / `getSearchPosts` (AniList) |
| `meta.ts` | `getMeta` (AniList) |
| `episodes.ts` | `getEpisodes` (pipe, merged across providers) |
| `stream.ts` | `getStream` (pipe sources → direct HLS) |
| `settings.ts` | Auto-subtitles toggle + request timeout |
