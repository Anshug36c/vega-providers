import { Info, ProviderContext } from "../types";
import {
  NO_IMAGE,
  animeLink,
  fetchMediaDetail,
  mediaTitle,
  parseMrLink,
  stripHtml,
} from "./mr";

function ratingString(avgScore: any): string | undefined {
  const n = typeof avgScore === "number" ? avgScore : parseFloat(String(avgScore || ""));
  if (isNaN(n) || n <= 0) return undefined;
  return (n / 10).toFixed(1);
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseMrLink(link);
  if (!parsed.anilistId) throw new Error(`Miruro: could not parse link "${link}"`);

  const detail: any = await fetchMediaDetail(providerContext, parsed.anilistId);
  if (!detail) throw new Error(`Miruro: no AniList details for id ${parsed.anilistId}`);

  const title = stripHtml(mediaTitle(detail)).trim() || String(parsed.anilistId);
  const cover = (detail.coverImage && (detail.coverImage.extraLarge || detail.coverImage.large)) || "";
  const banner = detail.bannerImage ? String(detail.bannerImage) : "";
  const image = cover || banner || NO_IMAGE;

  const synopsis =
    stripHtml(String(detail.description || "")).replace(/\s+/g, " ").trim() ||
    "No synopsis available for this title on Miruro.";

  const cast: string[] = [];
  const studioNodes =
    detail.studios && Array.isArray(detail.studios.nodes) ? detail.studios.nodes : [];
  for (const s of studioNodes) {
    const name = s && s.name ? String(s.name) : "";
    if (name && cast.indexOf(name) === -1) cast.push(name);
  }

  const format = String(detail.format || "").toUpperCase();
  const isMovie = format === "MOVIE";

  const out: Info = {
    title,
    synopsis,
    image,
    poster: banner && banner !== image ? banner : undefined,
    imdbId: "",
    isAnime: true,
    type: isMovie ? "movie" : "series",
    tags: Array.isArray(detail.genres) ? detail.genres.map((g: any) => String(g)) : [],
    cast: cast.length ? cast.slice(0, 10) : undefined,
    rating: ratingString(detail.averageScore),
    linkList: [{ title: "Episodes", episodesLink: animeLink(parsed.anilistId) }],
    webUrl: animeLink(parsed.anilistId),
  };
  return out;
};
