import { EpisodeLink, ProviderContext } from "../types";
import { PLAYER, fetchDetailHtml, heroImage, parseCzLink, parseSeasons } from "./cz";

// url is the season's episodesLink emitted by meta.ts:
//   https://player.cinezo.live/embed/tv/<id>/<season>/1
// Episode counts come from the season data embedded in the show's
// server-rendered detail page (episode titles are client-fetched on the
// site, so episodes are titled by number here).
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseCzLink(url);
  if (!parsed.id) return [];
  const season = parsed.season && parsed.season > 0 ? parsed.season : 1;

  let count = 0;
  let image = "";
  try {
    const html = await fetchDetailHtml(providerContext, "tv", parsed.id);
    const seasons = parseSeasons(html);
    for (const s of seasons) {
      if (s.season === season) {
        count = s.episodes;
        break;
      }
    }
    // ArrowTV detail pages carry no main-item poster_path; use the hero backdrop.
    image = heroImage(html).replace("/w1280/", "/w780/");
  } catch (e) {
    return [];
  }

  // If the embedded season data didn't include this season, still return
  // episode 1 so the show is playable rather than an empty list.
  if (!count || count < 1) count = 1;

  const episodes: EpisodeLink[] = [];
  for (let ep = 1; ep <= count; ep++) {
    episodes.push({
      title: `Episode ${ep}`,
      link: `${PLAYER}/embed/tv/${parsed.id}/${season}/${ep}`,
      image: image || undefined,
    });
  }
  return episodes;
};
