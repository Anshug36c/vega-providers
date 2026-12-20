import { EpisodeLink, ProviderContext } from "../types";
import { fetchSeasonEpisodes, parseVmLink, watchEpisodeLink } from "./vm";

// url is the season's episodesLink emitted by meta.ts:
//   https://vumeto.live/watch/tv/<id>/<season>/1?title=...&year=...
// Episode data comes from vumeto.live's keyless /api/season endpoint
// (works for regular series and anime alike).
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseVmLink(url);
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
      title: String(ep.title || "").trim() || `Episode ${n}`,
      link: watchEpisodeLink(parsed.id, season, n, parsed.title, parsed.year),
      description: ep.overview ? String(ep.overview) : undefined,
      image: ep.image ? String(ep.image) : undefined,
    });
  }
  return out;
};
