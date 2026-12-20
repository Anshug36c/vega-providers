import { Info, ProviderContext } from "../types";
import {
  BASE,
  NO_IMAGE,
  fetchDetail,
  parseCyLink,
  watchEpisodeLink,
  watchMovieLink,
} from "./cy";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseCyLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`Cyneva: could not parse type/id from link "${link}"`);
  }

  const d = await fetchDetail(providerContext, parsed.kind, parsed.id);
  const title = String(d.title || d.name || "").trim() || `Cyneva ${parsed.id}`;

  const tags: string[] = Array.isArray(d.genres)
    ? d.genres
        .map((g: any) => String((g && g.name) || g || "").trim())
        .filter((t: string) => t.length > 0)
    : [];

  const cast: string[] = Array.isArray(d.cast)
    ? d.cast
        .map((c: any) => String((c && c.name) || "").trim())
        .filter((t: string) => t.length > 0)
        .slice(0, 10)
    : [];

  const rating =
    typeof d.rating === "number" && !isNaN(d.rating)
      ? d.rating.toFixed(1)
      : d.rating !== undefined && d.rating !== null && d.rating !== ""
        ? String(d.rating)
        : undefined;

  let linkList: Info["linkList"] = [];
  if (parsed.kind === "tv") {
    const seasons = (Array.isArray(d.seasons) ? d.seasons : [])
      .map((s: any) => Number(s && s.seasonNumber) || 0)
      .filter((n: number) => n > 0);
    if (seasons.length) {
      linkList = seasons.map((n: number) => ({
        title: `Season ${n}`,
        episodesLink: watchEpisodeLink(parsed.id, n, 1),
      }));
    } else {
      linkList = [{ title: "Episodes", episodesLink: watchEpisodeLink(parsed.id, 1, 1) }];
    }
  } else {
    linkList = [
      {
        title: "Movie",
        directLinks: [
          {
            title: "Play Movie",
            link: watchMovieLink(parsed.id),
            type: "movie",
          },
        ],
      },
    ];
  }

  const info: Info = {
    title,
    synopsis: String(d.overview || "").trim() || "No synopsis available for this title on Cyneva.",
    image: String(d.posterUrl || NO_IMAGE),
    poster: d.backdropUrl ? String(d.backdropUrl) : undefined,
    logo: d.logoUrl ? String(d.logoUrl) : undefined,
    imdbId: String(d.imdbId || ""),
    tmdbId: String(parsed.id),
    type: parsed.kind === "tv" ? "series" : "movie",
    tags: tags.length ? tags : undefined,
    cast: cast.length ? cast : undefined,
    rating,
    linkList,
    webUrl: `${BASE}/${parsed.kind}/${parsed.id}`,
  };
  return info;
};
