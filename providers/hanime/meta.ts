import { Info, ProviderContext } from "../types";
import {
  absUrl,
  fetchSeriesProps,
  fetchVideoProps,
  parseHmLink,
  seriesLink,
  tagNames,
  videoLink,
} from "./hm";

// Metadata comes from the SSR page props of /videos/<slug> and
// /series/<slug>. A video that belongs to a multi-video series
// resolves to the SERIES info (with an episodes link); standalone
// videos resolve to a direct movie entry. Everything here is
// anime, so isAnime is always set.

function seriesInfo(s: any): Info {
  const slug = String(s?.slug || "");
  const tags = tagNames(s?.tags);
  const brand = s?.brand && s.brand.name ? String(s.brand.name) : "";
  return {
    title: String(s?.title || slug || "Hanime series"),
    synopsis: String(s?.synopsis || "").trim() || "No synopsis available for this series on Hanime.moe.",
    image: absUrl(s?.cover) || absUrl(s?.banner),
    poster: absUrl(s?.banner) || undefined,
    imdbId: "",
    type: "series",
    isAnime: true,
    tags: [...tags, ...(brand ? [brand] : [])].filter(Boolean),
    linkList: [{ title: "Episodes", episodesLink: seriesLink(slug) }],
    webUrl: seriesLink(slug),
  };
}

function movieInfo(v: any, s: any): Info {
  const slug = String(v?.slug || "");
  const tags = tagNames(s?.tags);
  const synopsis =
    String(v?.synopsis || v?.blurb || s?.synopsis || "").trim() ||
    "No synopsis available for this title on Hanime.moe.";
  return {
    title: String(v?.title || slug || "Hanime video"),
    synopsis,
    image: absUrl(v?.poster) || absUrl(v?.thumbnail) || absUrl(s?.cover),
    poster: absUrl(v?.thumbnail) || undefined,
    imdbId: "",
    type: "movie",
    isAnime: true,
    tags: tags.length ? tags : undefined,
    linkList: [
      {
        title: "Movie",
        directLinks: [{ title: "Play Movie", link: videoLink(slug), type: "movie" }],
      },
    ],
    webUrl: videoLink(slug),
  };
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseHmLink(link);
  if (!parsed.kind || !parsed.slug) {
    throw new Error(`Hanime: could not parse type/slug from link "${link}"`);
  }

  if (parsed.kind === "series") {
    const props = await fetchSeriesProps(providerContext, parsed.slug);
    const s = props?.series || {};
    const videos: any[] = Array.isArray(props?.videos) ? props.videos : [];
    if (videos.length === 1) {
      const vp = await fetchVideoProps(providerContext, String(videos[0].slug || parsed.slug)).catch(
        () => null,
      );
      if (vp?.video) return movieInfo(vp.video, vp.series || s);
      return movieInfo(videos[0], s);
    }
    return seriesInfo(s);
  }

  // video link
  const props = await fetchVideoProps(providerContext, parsed.slug);
  const v = props?.video || {};
  const s = props?.series || null;
  const count = s ? Number(s.videos_count) || 0 : 0;
  if (s && count > 1) return seriesInfo(s);
  return movieInfo(v, s);
};
