import { Info, ProviderContext } from "../types";
import {
  MalItem,
  cleanMarkup,
  fetchMalSearch,
  fetchShikimoriAnime,
  fetchTmdb,
  malTitle,
  NO_IMAGE,
  parseAniLink,
  tmdbImg,
  watchAnimeLink,
  watchMovieLink,
  watchTvLink,
} from "./ani";

function ratingString(v: any): string | undefined {
  const n = parseFloat(String(v === undefined || v === null ? "" : v));
  if (isNaN(n) || n <= 0) return undefined;
  return String(Math.round(n * 10) / 10);
}

function castNames(credits: any): string[] {
  const cast = credits && Array.isArray(credits.cast) ? credits.cast : [];
  const names: string[] = [];
  for (const c of cast) {
    const name = c && c.name ? String(c.name).trim() : "";
    if (name && names.indexOf(name) === -1) names.push(name);
    if (names.length >= 12) break;
  }
  return names;
}

function genreNamesOf(detail: any): string[] {
  const genres = detail && Array.isArray(detail.genres) ? detail.genres : [];
  return genres.map((g: any) => String((g && g.name) || "")).filter((n: string) => !!n);
}

async function tmdbMeta(
  providerContext: ProviderContext,
  kind: "movie" | "tv",
  id: string,
  slugTitle: string,
): Promise<Info> {
  const detailP = fetchTmdb(providerContext, `/${kind}/${id}`);
  const creditsP = fetchTmdb(providerContext, `/${kind}/${id}/credits`).catch(() => ({}));
  const extP =
    kind === "tv"
      ? fetchTmdb(providerContext, `/tv/${id}/external_ids`).catch(() => ({}))
      : Promise.resolve({});

  const [detail, credits, ext] = await Promise.all([detailP, creditsP, extP]);
  const title = String(detail.title || detail.name || slugTitle || `AniCine ${id}`).trim();
  const image = tmdbImg("w780", detail.poster_path) || tmdbImg("w780", detail.backdrop_path) || NO_IMAGE;
  const cast = castNames(credits);
  const tags = genreNamesOf(detail);
  const imdbId =
    detail.imdb_id || (ext && ext.imdb_id ? String(ext.imdb_id) : undefined) || undefined;

  if (kind === "movie") {
    const watch = watchMovieLink(id, title);
    const info: Info = {
      title,
      image,
      synopsis: String(detail.overview || "").trim(),
      imdbId,
      type: "movie",
      rating: ratingString(detail.vote_average),
      tags,
      cast,
      linkList: [
        {
          title: "Movie",
          directLinks: [{ title: "Play Movie", link: watch, type: "movie" }],
        },
      ],
      webUrl: watch,
    };
    return info;
  }

  const watch = watchTvLink(id, title);
  const seasonsRaw: any[] = Array.isArray(detail.seasons) ? detail.seasons : [];
  const seasons = seasonsRaw
    .filter((s: any) => s && s.season_number > 0 && s.episode_count > 0)
    .sort((a: any, b: any) => a.season_number - b.season_number);
  let linkList: Info["linkList"];
  if (seasons.length) {
    linkList = seasons.map((s: any) => ({
      title: `Season ${s.season_number}`,
      episodesLink: `${watch}?season=${s.season_number}&episode=1`,
    }));
  } else {
    linkList = [{ title: "Episodes", episodesLink: `${watch}?season=1&episode=1` }];
  }

  const info: Info = {
    title,
    image,
    synopsis: String(detail.overview || "").trim(),
    imdbId,
    type: "series",
    rating: ratingString(detail.vote_average),
    tags,
    cast,
    linkList,
    webUrl: watch,
  };
  return info;
}

function malRating(item: MalItem): string | undefined {
  const v = item.averageScore;
  if (v === undefined || v === null) return undefined;
  const n = parseFloat(String(v));
  if (isNaN(n) || n <= 0) return undefined;
  // AniList-style scores are 0-100; normalize to 0-10.
  return n >= 10 ? String(Math.round((n / 10) * 10) / 10) : String(Math.round(n * 10) / 10);
}

async function animeMeta(
  providerContext: ProviderContext,
  id: string,
  slug: string,
): Promise<Info> {
  const slugWords = slug.replace(/-/g, " ").trim();

  // AniCine-native data first: search the MAL proxy and match the
  // Shikimori id (the proxy has no by-id lookup).
  let mal: MalItem | null = null;
  if (slugWords) {
    try {
      const items = await fetchMalSearch(providerContext, slugWords, 1, 24);
      const want = parseInt(id, 10);
      mal =
        items.find(
          (it) =>
            (it.shikimoriId !== undefined && Number(it.shikimoriId) === want) ||
            Number(it.id) === want,
        ) || null;
    } catch (e) {
      mal = null;
    }
  }

  if (mal) {
    const title = malTitle(mal) || slugWords || `AniCine ${id}`;
    const cover: any = mal.coverImage || {};
    const image = String(cover.large || cover.extraLarge || mal.bannerImage || NO_IMAGE);
    const isMovie = String(mal.format || "").toUpperCase() === "MOVIE";
    const watch = watchAnimeLink(id, title);
    const info: Info = {
      title,
      image,
      synopsis: cleanMarkup(String(mal.description || "")),
      imdbId: "",
      type: isMovie ? "movie" : "series",
      rating: malRating(mal),
      tags: Array.isArray(mal.genres) ? mal.genres.map((g: any) => String(g)) : [],
      ...(isMovie
        ? {
            linkList: [
              {
                title: "Movie",
                directLinks: [{ title: "Play Movie", link: `${watch}?ep=1`, type: "movie" }],
              },
            ],
          }
        : {
            linkList: [{ title: "Season 1", episodesLink: `${watch}?ep=1` }],
          }),
      webUrl: watch,
    };
    return info;
  }

  // Fallback: Shikimori API directly (AniCine anime data is Shikimori-sourced).
  const d = await fetchShikimoriAnime(providerContext, id);
  const title =
    String((Array.isArray(d.english) && d.english[0]) || d.name || slugWords || `AniCine ${id}`).trim();
  const image = d.image && d.image.original ? `https://shikimori.io${d.image.original}` : NO_IMAGE;
  const isMovie = String(d.kind || "").toLowerCase() === "movie";
  const watch = watchAnimeLink(id, title);
  const info: Info = {
    title,
    image,
    synopsis: cleanMarkup(String(d.synopsis || "")),
    imdbId: "",
    type: isMovie ? "movie" : "series",
    rating: ratingString(d.score),
    tags: Array.isArray(d.genres)
      ? d.genres.map((g: any) => String((g && g.name) || "")).filter((n: string) => !!n)
      : [],
    ...(isMovie
      ? {
          linkList: [
            {
              title: "Movie",
              directLinks: [{ title: "Play Movie", link: `${watch}?ep=1`, type: "movie" }],
            },
          ],
        }
        : {
            linkList: [{ title: "Season 1", episodesLink: `${watch}?ep=1` }],
          }),
    webUrl: watch,
  };
  return info;
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseAniLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`AniCine: could not parse type/id from link "${link}"`);
  }

  if (parsed.kind === "anime") {
    return animeMeta(providerContext, parsed.id, parsed.slug);
  }
  return tmdbMeta(providerContext, parsed.kind, parsed.id, parsed.slug.replace(/-/g, " "));
};
