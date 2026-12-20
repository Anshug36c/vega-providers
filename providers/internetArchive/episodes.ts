import { EpisodeLink, ProviderContext } from "../types";
import {
  downloadUrl,
  fetchMetadata,
  groupEpisodeFiles,
  parseIdentifier,
  thumbUrl,
} from "./ia";

// Only used for series bundles (see isSeriesItem in meta.ts): items holding
// many episode-named files such as "01x01 Night of the Lizard.mp4".
// Episode links are direct archive.org download URLs; getStream recognises
// that shape and returns just that one file.
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const identifier = parseIdentifier(url);
  if (!identifier) return [];

  const { files } = await fetchMetadata(providerContext, identifier);
  return groupEpisodeFiles(files).map((ep) => ({
    title: ep.title,
    link: downloadUrl(identifier, ep.filename),
    image: thumbUrl(identifier),
  }));
};
