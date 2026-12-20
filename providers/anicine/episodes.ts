import { EpisodeLink, ProviderContext } from "../types";
import {
  fetchMalSearch,
  fetchShikimoriAnime,
  fetchTmdb,
  malTitle,
  parseAniLink,
  tmdbImg,
  watchAnimeLink,
  watchTvLink,
} from "./ani";

// url is the season's episodesLink emitted by meta.ts:
//   https://anicine.live/watch/tv/<id>-<slug>?season=<s>&episode=1
//   https://anicine.live/watch/anime/<id>-<slug>?ep=1
// Episode counts come from TMDB season data (TV) or the anime catalog
// entry (Shikimori-sourced). Episode titles are numbered only — the site
// does not expose per-episode titles in these APIs.
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseAniLink(url);
  if (!parsed.id) return [];

  if (parsed.kind === "tv") {
    const season = parsed.season && parsed.season > 0 ? parsed.season : 1;
    let count = 0;
    let title = parsed.slug.replace(/-/g, " ");
    let image: string | undefined;
    try {
      const detail = await fetchTmdb(providerContext, `/tv/${parsed.id}`);
      if (detail && detail.name) title = String(detail.name);
      const seasons: any[] = detail && Array.isArray(detail.seasons) ? detail.seasons : [];
      for (const s of seasons) {
        if (s && s.season_number === season) {
          count = s.episode_count || 0;
          break;
        }
      }
      const img = tmdbImg("w500", detail && (detail.backdrop_path || detail.poster_path));
      if (img) image = img;
    } catch (e) {
      return [];
    }
    if (!count || count < 1) count = 1;
    const base = watchTvLink(parsed.id, title);
    const episodes: EpisodeLink[] = [];
    for (let ep = 1; ep <= count; ep++) {
      episodes.push({
        title: `Episode ${ep}`,
        link: `${base}?season=${season}&episode=${ep}`,
        image,
      });
    }
    return episodes;
  }

  if (parsed.kind === "anime") {
    const slugWords = parsed.slug.replace(/-/g, " ").trim();
    let count = 0;
    let title = slugWords;
    let image: string | undefined;
    try {
      if (slugWords) {
        const items = await fetchMalSearch(providerContext, slugWords, 1, 24);
        const want = parseInt(parsed.id, 10);
        const mal =
          items.find(
            (it) =>
              (it.shikimoriId !== undefined && Number(it.shikimoriId) === want) ||
              Number(it.id) === want,
          ) || null;
        if (mal) {
          count = Number(mal.airedEpisodes || mal.episodes || 0);
          title = malTitle(mal) || title;
          const cover: any = mal.coverImage || {};
          image = String(cover.large || cover.extraLarge || mal.bannerImage || "") || undefined;
        }
      }
      if (!count) {
        const d = await fetchShikimoriAnime(providerContext, parsed.id);
        count = Number(d.episodes_aired || d.episodes || 0);
        if (d.name) title = String(d.name);
        if (!image && d.image && d.image.original) {
          image = `https://shikimori.io${d.image.original}`;
        }
      }
    } catch (e) {
      return [];
    }
    if (!count || count < 1) count = 1;
    const base = watchAnimeLink(parsed.id, title);
    const episodes: EpisodeLink[] = [];
    for (let ep = 1; ep <= count; ep++) {
      episodes.push({
        title: `Episode ${ep}`,
        link: `${base}?ep=${ep}`,
        image,
      });
    }
    return episodes;
  }

  return [];
};
