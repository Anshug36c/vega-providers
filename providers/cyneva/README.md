# Cyneva provider

Vega provider for [cyneva.space](https://cyneva.space) — a TMDB-backed
movie/TV streaming site with a keyless JSON API at
`https://api.cyneva.space`.

## API surface (all keyless)

| Purpose   | Endpoint |
|-----------|----------|
| Trending  | `GET /api/v1/catalog/trending?type=all\|movie\|tv&window=week&page=N` |
| Discover  | `GET /api/v1/catalog/discover?type=&page=&sortBy=&genreId=&year=` |
| Search    | `GET /api/v1/search?q=&page=&type=multi` |
| Detail    | `GET /api/v1/titles/<movie\|tv>/<tmdbId>` |
| Episodes  | `GET /api/v1/titles/tv/<tmdbId>/season/<n>` |
| Streams   | `GET /api/v1/streams/<movie\|tv>/<tmdbId>[?season=&episode=]` |

Cards carry full TMDB image URLs (`posterUrl`/`backdropUrl`). Stream
`sources[]` expose `serverName`, `kind`, `quality`, `resolution` and
`languages`; URLs may be relative proxy paths
(`/api/v1/proxy/hls/<id>?token=...`) resolved against the API origin —
the signed token carries the upstream headers, so proxy playlists play
with just the provider's stream headers. `subtitles[]` map to text
tracks directly.

## Links

- Posts: `/movie/<id>`, `/tv/<id>`
- Meta direct link: `/watch/movie/<id>`
- Episodes: `/watch/tv/<id>/<season>/<episode>`
