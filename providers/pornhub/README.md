# Pornhub provider

Catalog: pornhub.com's own server-rendered feeds — Latest
(`/video`), Most Viewed (`/video?o=mv`), Top Rated
(`/video?o=tr`), 15 category rows via `/video?c=<id>`, and
search via `/video/search?search=<q>`. Cards are
`li.pcVideoListItem` tiles with lazy `data-thumb_url` thumbs.

Playback: the video page carries `mediaDefinitions` inline;
per-height HLS entries are used directly and the signed
`get_media` endpoint completes any missing heights. Every
stream is playability-probe-filtered with one retry. No
cross-provider fallback (no TMDB overlap).
