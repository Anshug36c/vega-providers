import { Info, ProviderContext } from "../types";
import {
  BASE,
  PLAYER,
  fetchDetailHtml,
  firstBackdropPath,
  firstImdbId,
  firstPosterPath,
  firstVoteAverage,
  genreNames,
  parseCzLink,
  parseSeasons,
} from "./cz";

const TMDB_IMG_500 = "https://image.tmdb.org/t/p/w500";
const TMDB_IMG_780 = "https://image.tmdb.org/t/p/w780";

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseCzLink(link);
  if (!parsed.type || !parsed.id) {
    throw new Error(`Cinezo: could not parse type/id from link "${link}"`);
  }

  const html = await fetchDetailHtml(providerContext, parsed.type, parsed.id);
  const $: any = (providerContext.cheerio as any).load(html);

  const title = ($("h1").first().text() || "").replace(/\s+/g, " ").trim() || `Cinezo ${parsed.id}`;

  let synopsis = ($('meta[name="description"]').attr("content") || "").replace(/\s+/g, " ").trim();
  if (!synopsis) {
    let best = "";
    $("p").each((_: number, el: any) => {
      const t = $(el).text().replace(/\s+/g, " ").trim();
      if (t.length > best.length && t.indexOf("does not host") === -1) best = t;
    });
    synopsis = best;
  }

  const posterPath = firstPosterPath(html);
  let image = posterPath ? `${TMDB_IMG_500}${posterPath}` : "";
  if (!image) {
    // Fallback: hero image whose alt is the title (backdrop).
    const hero = $("img")
      .filter((_: number, el: any) => ($(el).attr("alt") || "") === title)
      .first()
      .attr("src");
    image = hero || "";
  }
  const backdropPath = firstBackdropPath(html);

  // Cast: <img alt="Actor name"> thumbnails inside the "Cast" section.
  const cast: string[] = [];
  $("h2, h3").each((_: number, el: any) => {
    if ($(el).text().replace(/\s+/g, " ").trim() === "Cast") {
      $(el)
        .parent()
        .find("img")
        .each((__: number, im: any) => {
          const name = ($(im).attr("alt") || "").trim();
          if (name && cast.indexOf(name) === -1) cast.push(name);
        });
    }
  });

  let finalCast = cast.slice(0, 10);
  if (!finalCast.length) {
    // Fallback: "Director: …" / "Created by: …" line in the visible text.
    const textOnly = $("body").text().replace(/\s+/g, " ");
    const m = textOnly.match(/(?:Director|Created by):\s*([A-Za-z][A-Za-z .'-]{1,48})/);
    if (m) finalCast = [m[1].trim()];
  }

  const vote = firstVoteAverage(html);
  const rating = vote !== undefined ? vote.toFixed(1) : undefined;

  // Genre chips directly after the h1 (<span class="cj-chip">Action</span>…).
  const tags: string[] = [];
  $("h1")
    .first()
    .next()
    .find("span")
    .each((_: number, el: any) => {
      const t = $(el).text().replace(/\s+/g, " ").trim();
      if (t && tags.indexOf(t) === -1) tags.push(t);
    });
  if (!tags.length) {
    for (const g of genreNames(html)) tags.push(g);
  }

  let linkList: Info["linkList"] = [];
  if (parsed.type === "tv") {
    const seasons = parseSeasons(html).filter((s) => s.season > 0);
    if (seasons.length) {
      linkList = seasons.map((s) => ({
        title: `Season ${s.season}`,
        episodesLink: `${PLAYER}/embed/tv/${parsed.id}/${s.season}/1`,
      }));
    } else {
      linkList = [
        { title: "Episodes", episodesLink: `${PLAYER}/embed/tv/${parsed.id}/1/1` },
      ];
    }
  } else {
    linkList = [
      {
        title: "Movie",
        directLinks: [
          {
            title: "Play Movie",
            link: `${BASE}/watch/movie/${parsed.id}`,
            type: "movie",
          },
        ],
      },
    ];
  }

  const info: Info = {
    title,
    synopsis: synopsis || "No synopsis available for this title on Cinezo.",
    image,
    poster: backdropPath ? `${TMDB_IMG_780}${backdropPath}` : undefined,
    imdbId: firstImdbId(html),
    type: parsed.type === "tv" ? "series" : "movie",
    tags,
    cast: finalCast.length ? finalCast : undefined,
    rating,
    linkList,
    webUrl: `${BASE}/${parsed.type}/${parsed.id}`,
  };
  return info;
};
