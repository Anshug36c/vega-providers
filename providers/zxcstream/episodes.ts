import { EpisodeLink, ProviderContext } from "../types";
import {
  WatchMeta,
  fetchSeasonEpisodes,
  img,
  parseZxLink,
  watchEpisodeLink,
} from "./zx";

// url is the season's episodesLink emitted by meta.ts:
//   https://zxcstream.com/watch/tv/<id>/<season>/1?title=...&year=...
// Episode data comes from zxcstream.com's keyless /database/season endpoint.
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseZxLink(url);
  if (!parsed.id) return [];
  const season = parsed.season && parsed.season > 0 ? parsed.season : 1;

  let eps: any[];
  try {
    eps = await fetchSeasonEpisodes(providerContext, parsed.id, season);
  } catch (e) {
    return [];
  }

  const meta: WatchMeta = {
    title: parsed.title,
    year: parsed.year,
    date: parsed.date,
    imdb: parsed.imdb,
  };

  const out: EpisodeLink[] = [];
  for (const ep of eps) {
    const n = Number(ep && ep.episode_number) || 0;
    if (!n) continue;
    out.push({
      title: String(ep.name || "").trim() || `Episode ${n}`,
      link: watchEpisodeLink(parsed.id, season, n, meta),
      description: ep.overview ? String(ep.overview) : undefined,
      image: img(ep.still_path, "w500") || undefined,
    });
  }
  return out;
};
