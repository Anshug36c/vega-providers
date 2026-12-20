import { EpisodeLink, ProviderContext } from "../types";
import { fetchSeason, parseKnLink, tmdbImg, tvLink } from "./kn";

// url is the episodesLink emitted by meta.ts:
//   https://kinora.lol/title/tv/<tmdbId>?season=<n>

export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseKnLink(url);
  if (parsed.kind !== "tv" || !parsed.id) return [];

  const season = parsed.season && parsed.season > 0 ? parsed.season : 1;
  let list: any[];
  try {
    list = await fetchSeason(providerContext, parsed.id, season);
  } catch (e) {
    return [];
  }
  return list.map((ep: any) => {
    const n = typeof ep.number === "number" ? ep.number : 1;
    const name = ep.name ? String(ep.name).trim() : "";
    return {
      title: name || `Episode ${n}`,
      link: `${tvLink(parsed.id)}?season=${season}&episode=${n}`,
      image: ep.still ? tmdbImg("w500", ep.still) : undefined,
    } as EpisodeLink;
  });
};
