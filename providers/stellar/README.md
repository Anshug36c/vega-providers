# Stellar (stellar.rip) — Vega Provider

Site: https://stellar.rip/en — Next.js streaming frontend, TMDB-backed
(detail URLs `/en/movie/<tmdbId>-<slug>`, `/en/tv/<tmdbId>-<slug>`).

## Architecture note (important)

stellar.rip's own APIs (`/api/tmdb/*`, `/api/ui/session`,
`/api/ui/playback`) are behind Cloudflare Turnstile "browser
verification" and return `403 TURNSTILE_REQUIRED` to non-browser
clients. A Vega provider runs no browser JS and cannot solve
Turnstile, so this provider is assembled from parts that work:

- **Catalog rows** — scraped from stellar.rip's server-rendered HTML
  pages (`/en/trending/movie`, `/en/movie/popular`, `/en/4k-contents`,
  ...), which render full media cards to plain HTTP clients. SSR list
  pages always serve page 1, so those rows paginate as a single page.
- **Detail / episodes / search / genres** — a keyless TMDB proxy
  (nflixtv.cc `/api/tmdb/*`) keyed by the same TMDB ids stellar uses.
- **Streams** — the cross-provider fallback fleet (Cyneva API +
  NFlixTV lanes), TMDB-id keyed and playability-probe-filtered.

Files: `catalog.ts` (rows), `posts.ts` (SSR rows + proxy genres/search),
`meta.ts` / `episodes.ts` (TMDB proxy), `stream.ts` (fallback fleet),
`st.ts` (shared helpers), `settings.ts`.
