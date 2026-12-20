import { Info, ProviderContext } from "../types";
import {
  BASE,
  PLAYER,
  fetchDetailHtml,
  firstImdbId,
  heroImage,
  parseCzLink,
  parseSeasons,
} from "./cz";

// ArrowTV detail theme differs from its sister site Cinezo:
//  - no <h1>; the title is the logo <img class="t-logo" alt="Title"> (or <title>)
//  - no main-item poster_path in the payload; hero is <img class="tz-pic">
//  - genres are <span class="t-chip"> inside .t-genres
//  - cast cards are .t-person with <b>Name</b><small>Character</small>
//    in the rail right after the "Cast" section head
//  - rating is inside .t-meta ("8.4/10"), director/creator in p.t-credit
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseCzLink(link);
  if (!parsed.type || !parsed.id) {
    throw new Error(`ArrowTV: could not parse type/id from link "${link}"`);
  }

  const html = await fetchDetailHtml(providerContext, parsed.type, parsed.id);
  const $: any = (providerContext.cheerio as any).load(html);

  let title = ($("img.t-logo").first().attr("alt") || "").replace(/\s+/g, " ").trim();
  if (!title) {
    title = ($("title").text() || "")
      .replace(/\s*—\s*ArrowTV\s*$/, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  if (!title) title = ($("h1").first().text() || "").replace(/\s+/g, " ").trim();
  if (!title) title = `ArrowTV ${parsed.id}`;

  let synopsis = ($('meta[name="description"]').attr("content") || "").replace(/\s+/g, " ").trim();
  if (!synopsis) {
    synopsis = ($(".t-overview p").first().text() || "").replace(/\s+/g, " ").trim();
  }
  if (!synopsis) {
    let best = "";
    $("p").each((_: number, el: any) => {
      const t = $(el).text().replace(/\s+/g, " ").trim();
      if (t.length > best.length && t.indexOf("does not host") === -1) best = t;
    });
    synopsis = best;
  }

  // Hero backdrop (w1280 -> w780 to keep card images lighter).
  const hero = heroImage(html) || ($("img.tz-pic").first().attr("src") || "");
  const image = hero ? hero.replace("/w1280/", "/w780/") : "";

  // Rating from .t-meta ("8.4/10"), falling back to any "x.x/10" in visible text.
  let rating: string | undefined;
  const metaText = ($(".t-meta").first().text() || "").replace(/\s+/g, " ");
  const rm = metaText.match(/([0-9]+(?:\.[0-9]+)?)\s*\/\s*10/);
  if (rm) rating = rm[1];
  if (!rating) {
    const vm = $("body").text().replace(/\s+/g, " ").match(/([0-9]+(?:\.[0-9]+)?)\/10/);
    if (vm) rating = vm[1];
  }

  // Genre chips.
  const tags: string[] = [];
  $(".t-genres span, span.t-chip").each((_: number, el: any) => {
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (t && tags.indexOf(t) === -1) tags.push(t);
  });

  // Cast: .t-person cards (<b>Name</b>) in the rail after the Cast heading.
  const cast: string[] = [];
  $("h2, h3").each((_: number, el: any) => {
    if ($(el).text().replace(/\s+/g, " ").trim() === "Cast") {
      $(el)
        .parent()
        .next()
        .find(".t-person b")
        .each((__: number, b: any) => {
          const name = $(b).text().replace(/\s+/g, " ").trim();
          if (name && cast.indexOf(name) === -1) cast.push(name);
        });
    }
  });

  let finalCast = cast.slice(0, 10);
  if (!finalCast.length) {
    // Fallback: "Director: …" / "Created by: …" credit line (p.t-credit).
    const credit = ($("p.t-credit").first().text() || "").replace(/\s+/g, " ").trim();
    const m = credit.match(/(?:Director|Created by)\s*:\s*(.+)$/);
    if (m) finalCast = [m[1].trim()];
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
    synopsis: synopsis || "No synopsis available for this title on ArrowTV.",
    image,
    poster: image || undefined,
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
