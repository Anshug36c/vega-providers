import { Info, ProviderContext } from "../types";
import {
  detailsLink,
  fetchTitle,
  img,
  isAnimeItem,
  parseTgLink,
  titleOf,
  watchEpisodeLink,
  watchMovieLink,
} from "./tg";

// Metadata comes from TungTube's own keyless detail endpoint
// (/api/title/<kind>/<id>), keyed by the TMDB id in the link.
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseTgLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`TungTube: could not parse type/id from link "${link}"`);
  }

  const d = await fetchTitle(providerContext, parsed.kind, parsed.id);
  const title = titleOf(d).trim() || `TungTube ${parsed.id}`;

  const tags: string[] = Array.isArray(d.genres)
    ? d.genres.map((g: any) => String(typeof g === "string" ? g : g?.name || "").trim()).filter((t: string) => t.length > 0)
    : [];

  const cast: string[] = Array.isArray(d.cast)
    ? d.cast
        .map((c: any) => String((c && c.name) || "").trim())
        .filter((t: string) => t.length > 0)
        .slice(0, 10)
    : [];

  const rv = parseFloat(String(d.rating ?? ""));
  const rating = isNaN(rv) ? undefined : rv.toFixed(1);

  const backdrop = img(d.backdrop, "w780");

  let linkList: Info["linkList"] = [];
  if (parsed.kind === "tv") {
    const seasons = (Array.isArray(d.seasons) ? d.seasons : [])
      .map((s: any) => ({
        n: Number(s?.number) || 0,
        count: Number(s?.episodes) || 0,
      }))
      .filter((s: { n: number; count: number }) => s.n > 0 && s.count > 0)
      .sort((a: { n: number }, b: { n: number }) => a.n - b.n)
      .map((s: { n: number }) => s.n);
    if (seasons.length) {
      linkList = seasons.map((n: number) => ({
        title: `Season ${n}`,
        episodesLink: watchEpisodeLink(parsed.id, n, 1),
      }));
    } else {
      linkList = [
        { title: "Episodes", episodesLink: watchEpisodeLink(parsed.id, 1, 1) },
      ];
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
    synopsis: String(d.overview || "").trim() || "No synopsis available for this title on TungTube.",
    image: img(d.poster, "w500") || backdrop,
    poster: backdrop || undefined,
    logo: d.logo ? img(d.logo, "w500") : undefined,
    imdbId: String(d.imdb_id || d.imdbId || ""),
    tmdbId: String(parsed.id),
    type: parsed.kind === "tv" ? "series" : "movie",
    isAnime: isAnimeItem(d) ? true : undefined,
    tags: tags.length ? tags : undefined,
    cast: cast.length ? cast : undefined,
    rating,
    linkList,
    webUrl: detailsLink(parsed.kind, Number(parsed.id)),
  };
  return info;
};
