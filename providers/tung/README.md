# TungTube provider

Catalog: media.tung.download's own keyless `/api/*` JSON (home hero,
browse with genre/lang filters, search, title details, seasons,
episodes).

Playback is torrent-backed and pass-gated. Stream lookups
(`GET /api/streams/<kind>/<id>?season=&episode=&hevc=1`) and
`POST /api/play` require the `tt_bp` cookie minted by
`GET /api/pass` — which itself only answers when the request carries
the `tt_js=1` bot-guard cookie the site's pwa.js sets (plus
same-origin fetch-metadata headers). An expired pass returns 403 +
`X-TT-Pass: renew`; the provider renews once and repeats, mirroring
the site's own fetch wrapper. `/api/play` races the listed torrents
server-side and returns a ready file on `v.tung.download` (keyless
there, incl. for players without cookies). Each played file is
offered twice: as the direct file and as the site's HLS remux
(`/h/<vtok>/<file_id>/0.000/index.m3u8`), whose fMP4 segments are
container-safe for every source type. Subtitles come from the play
response plus the site's `/api/subs/search` catalog.

If nothing plays on TungTube itself, the shared fallback fleet
(Cyneva API + NFlixTV lanes) covers playback, probe-filtered like
the other providers in this repo.
