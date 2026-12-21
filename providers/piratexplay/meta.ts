import { Info, ProviderContext } from "../types";
import {
  BASE,
  IMG,
  IMG_BIG,
  NO_IMAGE,
  fetchDetail,
  parsePxLink,
  watchEpisodeLink,
  watchMovieLink,
} from "./px";

// piratexplay.cc detail pages are embed-zoo shells (streams sit
// behind third-party players), so metadata comes from the keyless
// TMDB proxy keyed by the TMDB id in the piratexplay slug.
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parsePxLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`PirateXPlay: could not parse type/id from link "${link}"`);
  }

  const d = await fetchDetail(providerContext, parsed.kind, parsed.id);
  const title =
    String(d.title || d.name || "").trim() || parsed.title || `PirateXPlay ${parsed.id}`;
  const year = String(d.release_date || d.first_air_date || "").slice(0, 4);

  const tags: string[] = Array.isArray(d.genres)
    ? d.genres
        .map((g: any) => String((g && g.name) || g || "").trim())
        .filter((t: string) => t.length > 0)
    : [];

  const cast: string[] =
    d.credits && Array.isArray(d.credits.cast)
      ? d.credits.cast
          .map((c: any) => String((c && c.name) || "").trim())
          .filter((t: string) => t.length > 0)
          .slice(0, 10)
      : [];

  const rating =
    typeof d.vote_average === "number" && !isNaN(d.vote_average)
      ? d.vote_average.toFixed(1)
      : d.vote_average !== undefined && d.vote_average !== null && d.vote_average !== ""
        ? String(d.vote_average)
        : undefined;

  const imdbId = String(
    d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || "",
  );

  let linkList: Info["linkList"] = [];
  if (parsed.kind === "tv") {
    const seasons = (Array.isArray(d.seasons) ? d.seasons : [])
      .map((s: any) => Number(s && s.season_number) || 0)
      .filter((n: number) => n > 0);
    if (seasons.length) {
      linkList = seasons.map((n: number) => ({
        title: `Season ${n}`,
        episodesLink: watchEpisodeLink(parsed.id, n, 1, title, year),
      }));
    } else {
      linkList = [
        { title: "Episodes", episodesLink: watchEpisodeLink(parsed.id, 1, 1, title, year) },
      ];
    }
  } else {
    linkList = [
      {
        title: "Movie",
        directLinks: [
          {
            title: "Play Movie",
            link: watchMovieLink(parsed.id, title, year),
            type: "movie",
          },
        ],
      },
    ];
  }

  const info: Info = {
    title,
    synopsis: String(d.overview || "").trim() || "No synopsis available for this title on PirateXPlay.",
    image: d.poster_path ? `${IMG}${d.poster_path}` : NO_IMAGE,
    poster: d.backdrop_path ? `${IMG_BIG}${d.backdrop_path}` : undefined,
    imdbId,
    tmdbId: String(parsed.id),
    type: parsed.kind === "tv" ? "series" : "movie",
    tags: tags.length ? tags : undefined,
    cast: cast.length ? cast : undefined,
    rating,
    linkList,
    webUrl: parsed.path && parsed.path.indexOf("http") === 0 ? parsed.path : `${BASE}${parsed.path || ""}`,
  };
  return info;
}
