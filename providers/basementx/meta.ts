import { Info, ProviderContext } from "../types";
import { NO_IMAGE, fetchDetail, movieLink, parseBxLink, tmdbImg, tvLink } from "./bx";

function ratingString(vote: any): string | undefined {
  const n = typeof vote === "number" ? vote : parseFloat(String(vote || ""));
  if (isNaN(n) || n <= 0) return undefined;
  return n.toFixed(1);
}

async function getBxMeta(
  providerContext: ProviderContext,
  kind: "movie" | "tv",
  id: string,
): Promise<Info> {
  const detail: any = await fetchDetail(providerContext, kind, id);

  const title = String(detail.title || detail.name || `${kind === "tv" ? "TV" : "Movie"} ${id}`).trim();
  const posterPath = detail.poster || "";
  const backdropPath = detail.backdrop || "";
  const image = tmdbImg("w500", posterPath) || tmdbImg("w500", backdropPath) || NO_IMAGE;

  const tags: string[] = [];
  for (const g of Array.isArray(detail.genres) ? detail.genres : []) {
    const name = typeof g === "string" ? g : String((g && g.name) || "");
    if (name && tags.indexOf(name) === -1) tags.push(name);
  }

  const cast: string[] = [];
  for (const c of Array.isArray(detail.cast) ? detail.cast : []) {
    const name = c && c.name ? String(c.name) : "";
    if (name && cast.indexOf(name) === -1) cast.push(name);
    if (cast.length >= 10) break;
  }

  const imdbId = String(detail.imdb_id || "");

  let linkList: Info["linkList"];
  if (kind === "tv") {
    const seasons = (Array.isArray(detail.seasons) ? detail.seasons : [])
      .map((s: any) => (s ? s.number : undefined))
      .filter((n: any) => typeof n === "number" && n > 0)
      .sort((a: number, b: number) => a - b);
    if (seasons.length) {
      linkList = seasons.map((n: number) => ({
        title: `Season ${n}`,
        episodesLink: `${tvLink(id)}?season=${n}`,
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
    synopsis: String(detail.overview || "").trim() || "No synopsis available for this title on BasementX.",
    image,
    poster: backdropPath ? tmdbImg("w780", backdropPath) : undefined,
    imdbId,
    tmdbId: String(id),
    type: kind === "tv" ? "series" : "movie",
    tags,
    cast: cast.length ? cast.slice(0, 10) : undefined,
    rating: ratingString(detail.rating),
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
  const parsed = parseBxLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`BasementX: could not parse link "${link}"`);
  }
  return getBxMeta(providerContext, parsed.kind, parsed.id);
};
