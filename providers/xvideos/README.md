# Xvideos provider

Catalog: xvideos.com's own server-rendered feeds — Newest
(`/new/<page>`), Best This Month (`/best`, monthly listing),
tag/category pages (`/tags/<slug>[/<page>]`), and search
(`/?k=<query>&p=<n>`). Cards are `div.frame-block` tiles with
lazy-loaded thumbnails (`data-src`).

Playback: each video page (`/video.<token>/<slug>`) carries the
player config inline — `setVideoUrlHigh/Low` direct MP4s plus
the signed HLS master on the CDN. HLS variants are expanded
per quality; every stream is playability-probe-filtered with
one retry. There is no cross-provider fallback (no TMDB
overlap for this catalog).
