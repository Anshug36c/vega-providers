import { Info, ProviderContext } from "../types";
import {
  NO_IMAGE,
  animeLink,
  decodeEntities,
  fetchAnimeDetail,
  parseAniLink,
} from "./an";

function stripHtml(s: string): string {
  return decodeEntities(String(s || "").replace(/<[^>]*>/g, " "));
}

function ratingString(v: any): string | undefined {
  const n = typeof v === "number" ? v : parseFloat(String(v || ""));
  if (isNaN(n) || n <= 0) return undefined;
  return n.toFixed(1);
}

function isUrl(s: string): boolean {
  return /^https?:\/\//i.test(s);
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseAniLink(link);
  if (!parsed.slug) throw new Error(`Aniyan: could not parse link "${link}"`);

  const detail: any = await fetchAnimeDetail(providerContext, parsed.slug);
  if (!detail) throw new Error(`Aniyan: no details for "${parsed.slug}"`);

  const title = stripHtml(String(detail.title || detail.alternative || parsed.slug)).trim() || parsed.slug;
  const poster = detail.poster ? String(detail.poster) : "";
  const backdrop = detail.background_image ? String(detail.background_image) : "";
  const image = poster || backdrop || NO_IMAGE;

  const synopsis =
    stripHtml(String(detail.short_description || detail.description || ""))
      .replace(/\s+/g, " ")
      .trim() || "No synopsis available for this title on Aniyan.";

  const cast: string[] = [];
  const studios = Array.isArray(detail.studios) ? detail.studios : [];
  for (const s of studios) {
    const name = typeof s === "string" ? s : String((s && s.name) || "");
    if (name && cast.indexOf(name) === -1) cast.push(name);
  }

  const typeStr = String(detail.type || "").toUpperCase();
  const isMovie = typeStr === "MOVIE";

  const logoRaw = detail.anime_logo ? String(detail.anime_logo) : "";
  const tmdbRaw =
    detail.tmdb_id !== undefined && detail.tmdb_id !== null ? String(detail.tmdb_id) : "";

  const out: Info = {
    title,
    synopsis,
    image,
    poster: backdrop && backdrop !== image && isUrl(backdrop) ? backdrop : undefined,
    logo: logoRaw && isUrl(logoRaw) ? logoRaw : undefined,
    imdbId: "",
    tmdbId: tmdbRaw && tmdbRaw !== "0" && tmdbRaw !== "null" ? tmdbRaw : undefined,
    isAnime: true,
    type: isMovie ? "movie" : "series",
    tags: Array.isArray(detail.genres)
      ? detail.genres.map((g: any) => String(typeof g === "string" ? g : (g && g.name) || "")).filter((x: string) => !!x)
      : [],
    cast: cast.length ? cast.slice(0, 10) : undefined,
    rating: ratingString(detail.score !== undefined ? detail.score : detail.user_score),
    linkList: [{ title: "Episodes", episodesLink: animeLink(parsed.slug) }],
    webUrl: animeLink(parsed.slug),
  };
  return out;
};
