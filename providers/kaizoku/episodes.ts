import { EpisodeLink, ProviderContext } from "../types";
import { apiGetJson, parseKzLink, watchAnimeLink, watchShowLink } from "./kz";

// url is the season's episodesLink emitted by meta.ts:
//   https://kaizoku.site/watch/show/<tmdbId>/<season>/1?title=...&year=...
//   https://kaizoku.site/watch/anime/<slug>/1?title=...&year=...
// TV episodes: GET /api/catalog/tv/<id>/season/<n>
// Anime episodes: GET /api/streams/anime/episodes/<slug>
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseKzLink(url);
  if (!parsed.kind) return [];

  try {
    if (parsed.kind === "tv") {
      if (!parsed.id) return [];
      const season = parsed.season && parsed.season > 0 ? parsed.season : 1;
      const j = await apiGetJson(
        providerContext,
        `/api/catalog/tv/${encodeURIComponent(parsed.id)}/season/${season}`,
      );
      // Season endpoint returns the episode array directly as data
      // (some shapes wrap it as {episodes:[...]} — accept both).
      const seasonData = j && j.data;
      const eps = Array.isArray(seasonData) ? seasonData : (seasonData && seasonData.episodes) || [];
      const out: EpisodeLink[] = [];
      for (const ep of Array.isArray(eps) ? eps : []) {
        const n = Number(ep && ep.number) || 0;
        if (!n) continue;
        out.push({
          title: String(ep.title || "").trim() || `Episode ${n}`,
          link: watchShowLink(parsed.id, season, n, parsed.title, parsed.year),
          description: ep.overview ? String(ep.overview) : undefined,
          image: ep.imageUrl ? String(ep.imageUrl) : undefined,
        });
      }
      return out;
    }

    if (parsed.kind === "anime") {
      const slug = parsed.slug || parsed.id;
      if (!slug) return [];
      const j = await apiGetJson(
        providerContext,
        `/api/streams/anime/episodes/${encodeURIComponent(slug)}`,
      );
      const eps = (j && j.data) || [];
      const out: EpisodeLink[] = [];
      const seen = new Set<number>();
      for (const ep of Array.isArray(eps) ? eps : []) {
        const n = Number(ep && ep.number) || 0;
        if (!n || seen.has(n)) continue;
        seen.add(n);
        out.push({
          title: String(ep.title || "").trim() || `Episode ${n}`,
          link: watchAnimeLink(slug, n, parsed.title, parsed.year),
          description: ep.overview || ep.description ? String(ep.overview || ep.description) : undefined,
          image: ep.imageUrl || ep.image ? String(ep.imageUrl || ep.image) : undefined,
        });
      }
      out.sort((a, b) => {
        const na = Number((a.link.match(/\/(\d+)(?:[?#]|$)/) || [])[1]) || 0;
        const nb = Number((b.link.match(/\/(\d+)(?:[?#]|$)/) || [])[1]) || 0;
        return na - nb;
      });
      return out;
    }
  } catch (e) {
    return [];
  }
  return [];
};
