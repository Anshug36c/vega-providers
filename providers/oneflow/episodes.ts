import { EpisodeLink, ProviderContext } from "../types";
import { fetchTmdb, parseFlLink, tmdbImg, tvLink } from "./fl";

// url is the episodesLink emitted by meta.ts:
//   https://www.1flow.st/play?id=<tmdbId>&type=tv&season=<n>

export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseFlLink(url);
  if (parsed.kind !== "tv" || !parsed.id) return [];

  const season = parsed.season && parsed.season > 0 ? parsed.season : 1;
  let data: any;
  try {
    data = await fetchTmdb(providerContext, `/tv/${parsed.id}/season/${season}`, [
      ["language", "en-US"],
    ]);
  } catch (e) {
    return [];
  }
  const list = data && Array.isArray(data.episodes) ? data.episodes : [];
  return list.map((ep: any) => {
    const n = typeof ep.episode_number === "number" ? ep.episode_number : 1;
    const name = ep.name ? String(ep.name).trim() : "";
    return {
      title: name || `Episode ${n}`,
      link: `${tvLink(parsed.id)}&season=${season}&episode=${n}`,
      image: ep.still_path ? tmdbImg("w500", ep.still_path) : undefined,
    } as EpisodeLink;
  });
};
