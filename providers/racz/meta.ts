import { Info, ProviderContext } from "../types";
import {
  NO_IMAGE,
  animeLink,
  fetchAnimeInfo,
  fetchTmdb,
  movieLink,
  parseRzLink,
  tmdbImg,
  tvLink,
} from "./rz";

function ratingString(vote: any): string | undefined {
  const n = typeof vote === "number" ? vote : parseFloat(String(vote || ""));
  if (isNaN(n) || n <= 0) return undefined;
  return n.toFixed(1);
}

async function getAnimeMeta(providerContext: ProviderContext, providerId: string): Promise<Info> {
  const info = await fetchAnimeInfo(providerContext, providerId);
  const title = String(info.title || providerId).trim() || providerId;
  const poster = info.poster ? String(info.poster) : "";
  const backdrop = info.backgroundImage ? String(info.backgroundImage) : "";
  const image = poster || backdrop || NO_IMAGE;

  const cast: string[] = [];
  const studios = Array.isArray(info.studios) ? info.studios : [];
  for (const s of studios) {
    const name = typeof s === "string" ? s : String((s && s.name) || "");
    if (name && cast.indexOf(name) === -1) cast.push(name);
  }

  const isMovie = String(info.type || "").toUpperCase() === "MOVIE";

  const out: Info = {
    title,
    synopsis: String(info.synopsis || "").trim() || "No synopsis available for this title on Racz.",
    image,
    poster: backdrop && backdrop !== image ? backdrop : undefined,
    imdbId: "",
    isAnime: true,
    type: isMovie ? "movie" : "series",
    tags: Array.isArray(info.genres) ? info.genres.map((g: any) => String(g)) : [],
    cast: cast.length ? cast.slice(0, 10) : undefined,
    rating: ratingString(info.malScore !== undefined ? info.malScore : info.rating),
    linkList: [{ title: "Episodes", episodesLink: animeLink(providerId) }],
    webUrl: animeLink(providerId),
  };
  return out;
}

async function getTmdbMeta(
  providerContext: ProviderContext,
  kind: "movie" | "tv",
  id: string,
): Promise<Info> {
  const detail: any = await fetchTmdb(providerContext, `/${kind}/${id}`, [
    ["append_to_response", "external_ids,credits,recommendations"],
  ]);

  const title = String(detail.title || detail.name || `${kind === "tv" ? "TV" : "Movie"} ${id}`).trim();
  const posterPath = detail.poster_path || "";
  const backdropPath = detail.backdrop_path || "";
  const image = tmdbImg("w500", posterPath) || tmdbImg("w500", backdropPath) || NO_IMAGE;

  const tags: string[] = [];
  const genres = Array.isArray(detail.genres) ? detail.genres : [];
  for (const g of genres) {
    const name = g && g.name ? String(g.name) : "";
    if (name && tags.indexOf(name) === -1) tags.push(name);
  }

  const cast: string[] = [];
  const castList = detail.credits && Array.isArray(detail.credits.cast) ? detail.credits.cast : [];
  for (const c of castList) {
    const name = c && c.name ? String(c.name) : "";
    if (name && cast.indexOf(name) === -1) cast.push(name);
  }

  const imdbId = String(
    detail.imdb_id || (detail.external_ids && detail.external_ids.imdb_id) || "",
  );

  let linkList: Info["linkList"];
  if (kind === "tv") {
    const seasons = (Array.isArray(detail.seasons) ? detail.seasons : [])
      .filter((s: any) => s && typeof s.season_number === "number" && s.season_number > 0)
      .sort((a: any, b: any) => a.season_number - b.season_number);
    if (seasons.length) {
      linkList = seasons.map((s: any) => ({
        title: `Season ${s.season_number}`,
        episodesLink: `${tvLink(id)}?season=${s.season_number}`,
      }));
    } else {
      linkList = [{ title: "Episodes", episodesLink: `${tvLink(id)}?season=1` }];
    }
  } else {
    linkList = [
      {
        title: "Movie",
        directLinks: [
          {
            title: "Play Movie",
            link: movieLink(id),
            type: "movie",
          },
        ],
      },
    ];
  }

  const out: Info = {
    title,
    synopsis: String(detail.overview || "").trim() || "No synopsis available for this title on Racz.",
    image,
    poster: backdropPath ? tmdbImg("w780", backdropPath) : undefined,
    imdbId,
    tmdbId: String(id),
    type: kind === "tv" ? "series" : "movie",
    tags,
    cast: cast.length ? cast.slice(0, 10) : undefined,
    rating: ratingString(detail.vote_average),
    linkList,
    webUrl: kind === "tv" ? tvLink(id) : movieLink(id),
  };
  return out;
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseRzLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`Racz: could not parse link "${link}"`);
  }
  if (parsed.kind === "anime") return getAnimeMeta(providerContext, parsed.id);
  return getTmdbMeta(providerContext, parsed.kind, parsed.id);
};
