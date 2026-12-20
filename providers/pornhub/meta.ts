import { Info, ProviderContext } from "../types";
import { fetchVideoPage, parsePhLink, viewUrl } from "./ph";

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
  const parsed = parsePhLink(link);
  if (!parsed.vkey) {
    throw new Error(`Pornhub: could not parse viewkey from link "${link}"`);
  }

  const page = await fetchVideoPage(providerContext, parsed.vkey);
  const title = page.title || parsed.vkey;

  return {
    title,
    synopsis: "No synopsis available for this title on Pornhub.com.",
    image: page.image || "",
    imdbId: "",
    type: "movie",
    linkList: [
      {
        title: "Movie",
        directLinks: [{ title: "Play Movie", link: viewUrl(parsed.vkey), type: "movie" }],
      },
    ],
    webUrl: viewUrl(parsed.vkey),
  };
};
