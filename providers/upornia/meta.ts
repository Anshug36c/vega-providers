import { Info, ProviderContext } from "../types";
import { LABEL, SITE, fetchVideoMeta, parseTcLink, videoUrl } from "./tc";

// Metadata comes from the TubeCorp video-meta JSON
// (/api/json/video/<lifetime>/<b1>/<b3>/<id>.json).
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseTcLink(link);
  if (!parsed.id) {
    throw new Error(`${LABEL}: could not parse video id from link "${link}"`);
  }

  const meta = await fetchVideoMeta(providerContext, parsed.id);
  const title = meta.title || parsed.id;
  const url = videoUrl(parsed.id);

  return {
    title,
    synopsis:
      meta.description ||
      `No synopsis available for this title on ${SITE.replace(/^https?:\/\//, "")}.`,
    image: meta.image || "",
    imdbId: "",
    type: "movie",
    linkList: [
      {
        title: "Movie",
        directLinks: [{ title: "Play Movie", link: url, type: "movie" }],
      },
    ],
    webUrl: url,
  };
};
