import { Info, ProviderContext } from "../types";
import { absXhUrl, fetchVideoPage, parseXhLink } from "./xh";

// Metadata comes from the video page itself (initials
// videoModel title + og:image). Every entry is a video.
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parseXhLink(link);
  if (!parsed.token) {
    throw new Error(`XHamster: could not parse token from link "${link}"`);
  }

  const page = await fetchVideoPage(providerContext, parsed.path);
  const title = page.title || parsed.token;
  const url = absXhUrl(parsed.path);

  return {
    title,
    synopsis: "No synopsis available for this title on XHamster.com.",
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
