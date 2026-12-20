import { Info, ProviderContext } from "../types";
import {
  BASE,
  NO_IMAGE,
  fetchTitle,
  parseVmLink,
  watchEpisodeLink,
  watchMovieLink,
} from "./vm";

// Metadata comes from vumeto.live's own keyless /api/title endpoint,
// keyed by the TMDB id in the detail link. The site's hash route for a
// title is #/title/<kind>/<id>?type=<kind>.
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseVmLink(link);
  if (!parsed.kind || !parsed.id) {
    throw new Error(`Vumeto: could not parse type/id from link "${link}"`);
  }

  const d = await fetchTitle(providerContext, parsed.kind, parsed.id);
  const title = String(d.title || "").trim() || parsed.title || `Vumeto ${parsed.id}`;
  const year = String(d.year || "").trim() || parsed.year;

  const tags: string[] = Array.isArray(d.genres)
    ? d.genres.map((g: any) => String(g || "").trim()).filter((t: string) => t.length > 0)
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

  // Vumeto's title payload carries no IMDb id; "" is accepted by the app.
  const imdbId = String((d as any).imdbId || (d as any).imdb_id || "");

  let linkList: Info["linkList"] = [];
  if (parsed.kind === "tv") {
    const seasons = (Array.isArray(d.seasons) ? d.seasons : [])
      .map((s: any) => Number(s && s.number) || 0)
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

  const backdrop = String(d.backdrop || "");
  const info: Info = {
    title,
    synopsis: String(d.overview || "").trim() || "No synopsis available for this title on Vumeto.",
    image: String(d.poster || "") || NO_IMAGE,
    poster: backdrop ? backdrop.replace("/t/p/original/", "/t/p/w780/") : undefined,
    logo: String(d.logo || "") || undefined,
    imdbId,
    tmdbId: String(parsed.id),
    type: parsed.kind === "tv" ? "series" : "movie",
    isAnime: String(d.kind || "") === "anime" ? true : undefined,
    tags: tags.length ? tags : undefined,
    cast: cast.length ? cast : undefined,
    rating,
    linkList,
    webUrl: `${BASE}/#/title/${parsed.kind}/${parsed.id}?type=${parsed.kind}`,
  };
  return info;
};
