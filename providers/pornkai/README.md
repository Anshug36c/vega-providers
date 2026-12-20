# PornKai provider

Catalog: pornkai.com's JSON search feed
(`GET /api?method=search&query=&sort=&page=`), which returns HTML
card fragments — the same feed the site's infinite scroll
consumes. Categories are plain searches; rows are Latest
(`sort=recent`) and Popular (`sort=popular`).

Playback: PornKai is an aggregator — each `/view?key=<id>` page
embeds exactly one origin-tube player, resolved per host:

- **Pornhub** (`/embed/<viewkey>`): `mediaDefinitions` in the
  embed page, completed via its signed `get_media` endpoint.
- **XVideos/XNXX** (`/embedframe/<id>`): `setVideoUrlHigh/Low`
  MP4s plus the signed HLS master (expanded per quality).
- **PornL / TXXX** (TubeCorp stack): the embed's
  `window.constants` gives host + video id;
  `/api/videofile.php?video_id=…&lifetime=8640000` returns
  homoglyph-obfuscated base64 file URLs (Cyrillic lookalike
  characters stand in for Latin ones), decoded to direct MP4s.

xHamster embeds (`xh.partners` → Nuxt player fetching its config
client-side) are not resolved in this version — those titles
return no streams. There is no cross-provider fallback: this
catalog has no TMDB overlap, so every stream is probe-filtered.
