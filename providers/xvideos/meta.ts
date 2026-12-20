import { Info, ProviderContext } from "../types";
import { absVideoUrl, fetchVideoPage, parseXvLink } from "./xv";

// Metadata comes from the video page itself (<title> + og:image).
// Every entry is a standalone video.
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseXvLink(link);
  if (!parsed.token) {
    throw new Error(`XVideos: could not parse token from link "${link}"`);
  }

  const page = await fetchVideoPage(providerContext, parsed.path);
  const title = page.title || parsed.token;
  const url = absVideoUrl(parsed.path);

  return {
    title,
    synopsis: "No synopsis available for this title on Xvideos.com.",
    image: page.image || "",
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
