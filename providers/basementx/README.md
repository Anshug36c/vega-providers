# BasementX (vega provider)

Catalog/meta/search: keyless TMDB proxy data (same API shape as the Kinora
provider: browse/search/title/season).

Streams: the site's "Granite" (Vidrock) route —
`GET https://vidrock.net/api/movie/{tmdbId}` / `/api/tv/{id}/{s}/{e}` returns
per-server AES-256-GCM-encrypted source URLs; this provider decrypts them
in-provider (pure-JS AES-GCM, static player-bundle key in `bx.ts`).
Subtitles come from `https://sub.vdrk.site/v2/...`.

Detail/episode links use the site's canonical forms:
`/movie/<tmdbId>`, `/tv/<tmdbId>?season=<n>&episode=<n>`.
