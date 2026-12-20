import { EpisodeLink, ProviderContext } from "../types";
import { animeLink, fetchAnimeDetail, parseAniLink } from "./an";

// url is the episodesLink emitted by meta.ts:
//   https://aniyan.to/anime/<slug>

function chapterNumber(ch: any): number {
  const n = parseFloat(String(ch && ch.chapter_number !== undefined ? ch.chapter_number : ""));
  return isNaN(n) ? 0 : n;
}

export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseAniLink(url);
  if (!parsed.slug) return [];

  let detail: any;
  try {
    detail = await fetchAnimeDetail(providerContext, parsed.slug);
  } catch (e) {
    return [];
  }
  if (!detail) return [];

  const chapters: any[] = Array.isArray(detail.chapters) ? detail.chapters.slice() : [];
  chapters.sort((a, b) => chapterNumber(a) - chapterNumber(b));

  const links: EpisodeLink[] = [];
  for (const ch of chapters) {
    if (!ch || ch.id === undefined || ch.id === null) continue;
    const n = chapterNumber(ch);
    const epTitle = ch.title ? String(ch.title).trim() : "";
    links.push({
      title: epTitle || `Episode ${n || ch.id}`,
      link: `${animeLink(parsed.slug)}?chapter=${encodeURIComponent(String(ch.id))}&ep=${n || 1}`,
    } as EpisodeLink);
  }

  if (!links.length) {
    // Some movie entries expose only latest_sid instead of a chapters list.
    const sid = detail.latest_sid;
    if (sid !== undefined && sid !== null && String(sid) !== "") {
      links.push({
        title: "Episode 1",
        link: `${animeLink(parsed.slug)}?chapter=${encodeURIComponent(String(sid))}&ep=1`,
      } as EpisodeLink);
    }
  }

  return links;
};
