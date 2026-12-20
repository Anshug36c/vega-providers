import { EpisodeLink, ProviderContext } from "../types";
import { fetchSeasonEpisodes, img, parseTgLink, watchEpisodeLink } from "./tg";

// url is the season's episodesLink emitted by meta.ts:
//   https://media.tung.download/watch/tv/<id>/<season>/1
// Episode data comes from TungTube's keyless /api/season/<id>/<n>.
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseTgLink(url);
  if (!parsed.id) return [];
  const season = parsed.season && parsed.season > 0 ? parsed.season : 1;

  let eps: any[];
  try {
    eps = await fetchSeasonEpisodes(providerContext, parsed.id, season);
  } catch (e) {
    return [];
  }

  const out: EpisodeLink[] = [];
  for (const ep of eps) {
    const n = Number(ep && ep.number) || 0;
    if (!n) continue;
    out.push({
      title: String(ep.name || "").trim() || `Episode ${n}`,
      link: watchEpisodeLink(parsed.id, season, n),
      description: ep.overview ? String(ep.overview) : undefined,
      image: img(ep.still, "w500") || undefined,
    });
  }
  return out;
};
