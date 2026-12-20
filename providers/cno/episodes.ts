import { EpisodeLink, ProviderContext } from "../types";
import { fetchSeason, img, parseCnLink, watchEpisodeLink } from "./cn";

// url is the season's episodesLink emitted by meta.ts:
//   https://cno.to/watch/tv/<id>/<season>/1
// Episode data comes from cno.to's keyless /api/tv/<id>/season/<n>.
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseCnLink(url);
  if (!parsed.id) return [];
  const season = parsed.season && parsed.season > 0 ? parsed.season : 1;

  let eps: any[];
  try {
    eps = await fetchSeason(providerContext, parsed.id, season);
  } catch (e) {
    return [];
  }

  const out: EpisodeLink[] = [];
  for (const ep of eps) {
    const n = Number(ep && ep.episode) || 0;
    if (!n) continue;
    out.push({
      title: String(ep.title || "").trim() || `Episode ${n}`,
      link: watchEpisodeLink(parsed.id, season, n),
      description: ep.overview ? String(ep.overview) : undefined,
      image: img(ep.still, "w500") || undefined,
    });
  }
  return out;
};
