# Hanime.moe provider

Catalog: hanime.moe's own Inertia SSR pages (home recent/releases,
trending, browse-videos with tag filters, search). Every page
embeds its props as JSON in a `data-page` attribute; the provider
extracts them with cheerio — no account or API key needed. Videos
are the streamable unit (`/videos/<slug>`); videos belonging to a
multi-video series resolve to the series page (episodes list).

Playback: a video page's `sources` are Vimbed iframe embeds
(`vimbed.net/e/<id>`, sometimes `demo.vimbed.com`). The embed
page's Inertia props expose a keyless HLS master playlist
(`video.stream_url`) plus VTT subtitle tracks; masters are
expanded into per-quality variant streams. Direct-file sources,
if any appear, are used as-is.

If no source plays, the provider maps the series title to a TMDB
id via the shared NFlixTV search proxy (exact-title matches only)
and falls back to the cross-provider fleet (Cyneva API + NFlixTV
lanes), probe-filtered like the other providers in this repo.
