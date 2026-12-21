import { Info, ProviderContext } from "../types";
import {
  BASE,
  NO_IMAGE,
  detailLink,
  fetchDetailJson,
  parseKzLink,
  stripHtml,
  watchAnimeLink,
  watchMovieLink,
  watchShowLink,
} from "./kz";

// Metadata comes from kaizoku.site's keyless catalog API:
//   GET /api/catalog/<kind>/<id>   (anime id = slug, movie/tv id = tmdb id)
// The API carries no IMDb id, so imdbId is "".
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseKzLink(link);
  if (!parsed.kind || (!parsed.id && !parsed.slug)) {
    throw new Error(`Kaizoku: could not parse type/id from link "${link}"`);
  }

  const detailId = parsed.kind === "anime" ? parsed.slug || parsed.id : parsed.id;
  const d = await fetchDetailJson(providerContext, parsed.kind, detailId);
  if (!d) {
    throw new Error(`Kaizoku: no detail data for "${link}"`);
  }

  const t = d.title || {};
  const title =
    String((typeof t === "string" ? t : t.primary || t.english || t.original || "") || "").trim() ||
    parsed.title ||
    `Kaizoku ${detailId}`;
  const year = String(d.year || parsed.year || "");

  const tagList: string[] = Array.isArray(d.genres)
    ? d.genres.map((g: any) => String((g && g.name) || g || "").trim()).filter((x: string) => x.length > 0)
    : [];
  if (!tagList.length && Array.isArray(d.tags)) {
    for (const g of d.tags) {
      const s = String((g && g.name) || g || "").trim();
      if (s) tagList.push(s);
    }
  }

  const cast: string[] = Array.isArray(d.cast)
    ? d.cast
        .map(
          (c: any) =>
            String(
              (c && c.person && c.person.name) || (c && c.name) || (c && c.character && c.character.name) || "",
            ).trim(),
        )
        .filter((x: string) => x.length > 0)
        .slice(0, 10)
    : [];

  const rating =
    typeof d.score === "number" && !isNaN(d.score)
      ? String(d.score)
      : d.score !== undefined && d.score !== null && d.score !== ""
        ? String(d.score)
        : undefined;

  const synopsis =
    String(d.overview || "").trim() ||
    stripHtml(String(d.descriptionHtml || "")) ||
    "No synopsis available for this title on Kaizoku.";

  const slug = String(d.slug || parsed.slug || "");

  let linkList: Info["linkList"] = [];
  if (parsed.kind === "tv") {
    const seasons = (Array.isArray(d.seasons) ? d.seasons : [])
      .map((s: any) => Number(s && s.seasonNumber) || 0)
      .filter((n: number) => n > 0);
    if (seasons.length) {
      linkList = seasons.map((n: number) => ({
        title: `Season ${n}`,
        episodesLink: watchShowLink(parsed.id, n, 1, title, year),
      }));
    } else {
      linkList = [
        { title: "Episodes", episodesLink: watchShowLink(parsed.id, 1, 1, title, year) },
      ];
    }
  } else if (parsed.kind === "anime") {
    linkList = [
      { title: "Episodes", episodesLink: watchAnimeLink(slug || detailId, 1, title, year) },
    ];
  } else {
    linkList = [
      {
        title: "Movie",
        directLinks: [
          { title: "Play Movie", link: watchMovieLink(parsed.id, title, year), type: "movie" },
        ],
      },
    ];
  }

  const info: Info = {
    title,
    synopsis,
    image: d.posterUrl ? String(d.posterUrl) : NO_IMAGE,
    poster: d.backdropUrl ? String(d.backdropUrl) : undefined,
    logo: d.logoUrl ? String(d.logoUrl) : undefined,
    imdbId: "",
    tmdbId: parsed.kind === "anime" ? undefined : String(parsed.id || d.id || ""),
    type: parsed.kind === "movie" ? "movie" : "series",
    tags: tagList.length ? tagList : undefined,
    cast: cast.length ? cast : undefined,
    rating,
    linkList,
    webUrl: detailLink(parsed.kind, String(d.id || parsed.id), slug),
  };
  void BASE;
  return info;
};
