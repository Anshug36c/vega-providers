import { EpisodeLink, ProviderContext } from "../types";
import { IMG_STILL, fetchSeason, parsePxLink, watchEpisodeLink } from "./px";

// url is the season's episodesLink emitted by meta.ts:
//   https://piratexplay.cc/watch/tv/<id>/<season>/1?title=...&year=...
// Season data comes from the keyless TMDB proxy (piratexplay.cc
// episode pages are embed shells with no usable episode metadata).
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parsePxLink(url);
  if (!parsed.id) return [];
  const season = parsed.season && parsed.season > 0 ? parsed.season : 1;

  let data: any;
  try {
    data = await fetchSeason(providerContext, parsed.id, season);
  } catch (e) {
    return [];
  }

  const eps = Array.isArray(data && data.episodes) ? data.episodes : [];
  const out: EpisodeLink[] = [];
  for (const ep of eps) {
    const n = Number(ep && ep.episode_number) || 0;
    if (!n) continue;
    out.push({
      title: String(ep.name || "").trim() || `Episode ${n}`,
      link: watchEpisodeLink(parsed.id, season, n, parsed.title, parsed.year),
      description: ep.overview ? String(ep.overview) : undefined,
      image: ep.still_path ? `${IMG_STILL}${ep.still_path}` : undefined,
    });
  }
  return out;
};
