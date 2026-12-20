import { EpisodeLink, ProviderContext } from "../types";

// Xvideos.com is a flat video catalog — there are no series or
// episode groupings, so this always returns an empty list. It
// exists only to satisfy the provider module contract.
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  void url;
  void providerContext;
  return [];
};
