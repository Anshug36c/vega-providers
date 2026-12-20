import { Info, ProviderContext } from "../types";
import { fetchViewPage, parsePkLink, viewLink } from "./pk";

// Metadata comes from the /view?key=<id> page itself (title tag +
// main thumbnail). Every entry is a standalone video.
export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const parsed = parsePkLink(link);
  if (!parsed.key) {
    throw new Error(`PornKai: could not parse key from link "${link}"`);
  }

  const page = await fetchViewPage(providerContext, parsed.key);
  const title = page.title || parsed.key;

  return {
    title,
    synopsis: "No synopsis available for this title on PornKai.com.",
    image: page.image || "",
    imdbId: "",
    type: "movie",
    linkList: [
      {
        title: "Movie",
        directLinks: [{ title: "Play Movie", link: viewLink(parsed.key), type: "movie" }],
      },
    ],
    webUrl: viewLink(parsed.key),
  };
};
