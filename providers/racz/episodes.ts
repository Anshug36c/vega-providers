import { EpisodeLink, ProviderContext } from "../types";
import {
  animeLink,
  fetchAnimeEpisodes,
  fetchTmdb,
  parseRzLink,
  tmdbImg,
  tvLink,
} from "./rz";

// url is the episodesLink emitted by meta.ts:
//   https://www.racz.to/tv/<tmdbId>?season=<n>
//   https://www.racz.to/anime/<providerId>

export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseRzLink(url);
  if (!parsed.kind || !parsed.id) return [];

  if (parsed.kind === "anime") {
    let eps: Awaited<ReturnType<typeof fetchAnimeEpisodes>>;
    try {
      eps = await fetchAnimeEpisodes(providerContext, parsed.id);
    } catch (e) {
      return [];
    }
    return eps.map((ep) => {
      const n = typeof ep.episode_no === "number" ? ep.episode_no : parseInt(String(ep.episode_no), 10);
      const epTitle = ep.title ? String(ep.title).trim() : "";
      return {
        title: epTitle || `Episode ${isNaN(n) ? ep.id : n}`,
        link: `${animeLink(parsed.id)}?ep=${isNaN(n) ? 1 : n}&eid=${encodeURIComponent(String(ep.id))}`,
      } as EpisodeLink;
    });
  }

  if (parsed.kind === "tv") {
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
        link: `${tvLink(parsed.id)}?season=${season}&episode=${n}`,
        image: ep.still_path ? tmdbImg("w500", ep.still_path) : undefined,
      } as EpisodeLink;
    });
  }

  return [];
};
