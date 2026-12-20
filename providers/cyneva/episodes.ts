import { EpisodeLink, ProviderContext } from "../types";
import { fetchSeason, parseCyLink, watchEpisodeLink } from "./cy";

// url is the season's episodesLink emitted by meta.ts:
//   https://cyneva.space/watch/tv/<id>/<season>/1
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseCyLink(url);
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
    const n = Number(ep && ep.episodeNumber) || 0;
    if (!n) continue;
    out.push({
      title: String(ep.name || "").trim() || `Episode ${n}`,
      link: watchEpisodeLink(parsed.id, season, n),
      description: ep.overview ? String(ep.overview) : undefined,
      image: ep.stillUrl ? String(ep.stillUrl) : undefined,
    });
  }
  return out;
};
