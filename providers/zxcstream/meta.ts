import { Info, ProviderContext } from "../types";
import {
  SITE,
  fetchDetails,
  fetchImdbId,
  img,
  isAnimeItem,
  parseZxLink,
  titleOf,
  watchEpisodeLink,
  watchMovieLink,
  yearOf,
} from "./zx";

// Metadata comes from zxcstream.com's keyless /database/details endpoint,
// keyed by the TMDB id in the detail link (/details/<kind>/<id>).
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseZxLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`ZXCStream: could not parse type/id from link "${link}"`);
  }

  const d = await fetchDetails(providerContext, parsed.kind, parsed.id);
  const title = titleOf(d).trim() || `ZXCStream ${parsed.id}`;
  const date = String(d.release_date || d.first_air_date || "");
  const year = yearOf(date);
  let imdbId = String(d.imdb_id || "");
  if (!imdbId) imdbId = await fetchImdbId(providerContext, parsed.kind, parsed.id);

  const watchMeta = { title, year, date, imdb: imdbId };

  const tags: string[] = Array.isArray(d.genres)
    ? d.genres.map((g: any) => String((g && g.name) || "").trim()).filter((t: string) => t.length > 0)
    : [];

  const cast: string[] = Array.isArray(d.credits?.cast)
    ? d.credits.cast
        .map((c: any) => String((c && c.name) || "").trim())
        .filter((t: string) => t.length > 0)
        .slice(0, 10)
    : [];

  const rating =
    typeof d.vote_average === "number" && !isNaN(d.vote_average)
      ? d.vote_average.toFixed(1)
      : undefined;

  const backdrop = img(d.backdrop_path, "w780");
  const logoPath = Array.isArray(d.images?.logos) ? d.images.logos[0]?.file_path : "";

  let linkList: Info["linkList"] = [];
  if (parsed.kind === "tv") {
    const seasons = (Array.isArray(d.seasons) ? d.seasons : [])
      .map((s: any) => ({
        n: Number(s?.season_number) || 0,
        count: Number(s?.episode_count) || 0,
      }))
      .filter((s: { n: number; count: number }) => s.n > 0 && s.count > 0)
      .sort((a: { n: number }, b: { n: number }) => a.n - b.n)
      .map((s: { n: number }) => s.n);
    if (seasons.length) {
      linkList = seasons.map((n: number) => ({
        title: `Season ${n}`,
        episodesLink: watchEpisodeLink(parsed.id, n, 1, watchMeta),
      }));
    } else {
      linkList = [
        { title: "Episodes", episodesLink: watchEpisodeLink(parsed.id, 1, 1, watchMeta) },
      ];
    }
  } else {
    linkList = [
      {
        title: "Movie",
        directLinks: [
          {
            title: "Play Movie",
            link: watchMovieLink(parsed.id, watchMeta),
            type: "movie",
          },
        ],
      },
    ];
  }

  const info: Info = {
    title,
    synopsis: String(d.overview || "").trim() || "No synopsis available for this title on ZXCStream.",
    image: img(d.poster_path, "w500") || backdrop,
    poster: backdrop || undefined,
    logo: logoPath ? img(logoPath, "w500") : undefined,
    imdbId,
    tmdbId: String(parsed.id),
    type: parsed.kind === "tv" ? "series" : "movie",
    isAnime: isAnimeItem(d) ? true : undefined,
    tags: tags.length ? tags : undefined,
    cast: cast.length ? cast : undefined,
    rating,
    linkList,
    webUrl: `${SITE}/details/${parsed.kind}/${parsed.id}`,
  };
  return info;
};
