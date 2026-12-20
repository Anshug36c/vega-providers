# XHamster provider

Catalog: xhamster.com's server-rendered feeds — homepage
(`/?page=<n>`), tag/category pages (`/tags/<slug>[/<page>]`,
most alias to `/categories/<slug>`), and search
(`/search/<q>?page=<n>`). Listing data lives in the
`window.initials` JSON (`videoThumbProps` objects), not in
anchor cards.

Playback: the main video page's initials carry the player
config — a signed multi-variant HLS master plus signed
per-quality MP4s (`<height>p.h264.mp4`). HLS variants are
expanded per quality; every stream is
playability-probe-filtered with one retry. (The `/embed/`
player config is null — resolution must use the main page.)
No cross-provider fallback (no TMDB overlap).
