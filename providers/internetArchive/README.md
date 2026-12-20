# Internet Archive — Vega Provider

A Vega provider for [archive.org](https://archive.org): public-domain and
openly-licensed films you can stream and download in Vega. No API key,
no account, nothing to scrape with a headless browser — everything goes
through the Archive's public JSON APIs.

## How it works

| File | What it does |
| --- | --- |
| `catalog.ts` | Home rows + genres. Filters are archive.org Lucene queries (`<query>\|\|<sort>`), anchored to curated collections (`feature_films`, `animationandcartoons`, `SciFi_Horror`, `prelinger`) and restricted to `mediatype:(movies)`. |
| `posts.ts` | `getPosts` runs the catalog query against `advancedsearch.php` (24/page); `getSearchPosts` searches title/description words, sorted by downloads. Posters are `https://archive.org/services/img/<identifier>`. |
| `meta.ts` | Fetches `https://archive.org/metadata/<identifier>` → title, cleaned synopsis, subject tags, director/creator, IMDb id when the item lists one. |
| `episodes.ts` | Series bundles only (see below). |
| `stream.ts` | Resolves the item's files into playable servers (below). |
| `settings.ts` | Preferred quality, allowed resolutions, subtitles toggle, request timeout — read back through `kvStore`. |
| `ia.ts` | Shared helpers (search/metadata fetch, file scoring/deduping, episode grouping, subtitle matching). Bundled into each module by esbuild. |

## Streams

An archive.org item usually contains many encodes of the same video
(original, web MP4, a tiny `_512kb` version, legacy iPod/PSP encodes…).
`stream.ts` keeps only `.mp4` / `.webm` / `.m3u8` files, deduplicates to
one file per height preferring h.264 web derivatives over device encodes,
and returns them as servers labelled by quality. `.srt`/`.vtt` files
sitting next to the video (archive.org auto-captions included) are
attached as subtitles. Streaming puts m3u8/best first; downloads put the
best direct file first (Quick Download uses server #1), per the guide.

Items that are really series bundles — many files named like
`01x01 Night of the Lizard.mp4` — are detected in `meta.ts`, returned as
`type: "series"`, and their episodes are listed/grouped by `episodes.ts`
(best encode per episode code). Everything else is treated as a movie.

## Limitations

- Movies only (`mediatype:(movies)`). Audio, texts, images, software and
  TV-broadcast items from archive.org are out of scope.
- An item only plays if it has an mp4/webm/m3u8 file. Some items only
  carry mkv/mpeg originals and will show no servers.
- Quality is the file's real pixel height (e.g. `872` for Sintel), not a
  marketing label.
- IMDb enrichment only when the item's own metadata/description
  contains a `tt…` id.

## Test

```sh
npm install
npm run build
npm run test:provider -- internetArchive getPosts --rebuild
npm run test:provider -- internetArchive getMeta --rebuild
npm run test:provider -- internetArchive getStream --rebuild
npm test -- internetArchive
```

In the app: `npm run auto` (build + dev server on port 3001), then
**Settings → Provider Manager → Available Providers → Add Provider
Source** and enter the server URL (`http://<your-ip>:3001` or
`http://<your-ip>:3001/manifest.json`).

To publish: push this repository (including the built `dist/`) to
GitHub as `vega-providers`, then in Vega add the source by GitHub
username. Bump `version` in `manifest.json` for updates.
