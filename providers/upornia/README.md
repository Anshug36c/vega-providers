# UPornia provider

Catalog: upornia.com's TubeCorp JSON API — Latest
(`sort=latest-updates`), Most Popular and Top Rated rows from
`/api/json/videos2/`, 15 category rows via
`section=categories` (object = category dir slug), and search
via `/api/videos2.php`.

Playback: `/api/videofile.php?video_id=<id>&lifetime=8640000`
returns homoglyph-obfuscated base64 file URLs (Cyrillic
lookalike characters stand in for Latin ones); decoded to
direct MP4s. Every stream is playability-probe-filtered with
one retry. No cross-provider fallback (no TMDB overlap).
