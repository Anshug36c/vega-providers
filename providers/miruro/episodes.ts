import { EpisodeLink, ProviderContext } from "../types";
import {
  CATEGORY_PREF,
  animeLink,
  fetchPipeEpisodes,
  orderedProviders,
  parseMrLink,
  providerEpisodes,
} from "./mr";

// url is the episodesLink emitted by meta.ts:
//   https://miruro.to/anime/<anilistId>
//
// Miruro exposes episodes per provider (kiwi, hop, ...) and audio
// category (sub/ssub/dub) via the secure pipe. Vega shows one list, so
// providers are merged by episode number: highest-preference provider
// that has the episode wins, preferring sub > ssub > dub inside it.
// The chosen provider/category/raw episode id travels in the link.

export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseMrLink(url);
  if (!parsed.anilistId) return [];

  let data: Awaited<ReturnType<typeof fetchPipeEpisodes>>;
  try {
    data = await fetchPipeEpisodes(providerContext, parsed.anilistId);
  } catch (e) {
    return [];
  }

  const providers = orderedProviders(data);
  if (!providers.length) return [];

  const byNumber = new Map<number, { provider: string; category: string; ep: any }>();
  for (const provider of providers) {
    for (const category of CATEGORY_PREF) {
      const list = providerEpisodes(data, provider, category);
      for (const ep of list) {
        const n = ep && typeof ep.number === "number" ? ep.number : parseFloat(String((ep && ep.number) || ""));
        if (isNaN(n) || !ep || !ep.id) continue;
        const key = Math.round(n * 1000);
        if (!byNumber.has(key)) byNumber.set(key, { provider, category, ep });
      }
    }
  }

  const keys = Array.from(byNumber.keys()).sort((a, b) => a - b);
  const base = animeLink(parsed.anilistId);
  return keys.map((key) => {
    const { provider, category, ep } = byNumber.get(key) as { provider: string; category: string; ep: any };
    const n = typeof ep.number === "number" ? ep.number : parseFloat(String(ep.number));
    const epTitle = ep.title ? String(ep.title).trim() : "";
    const link =
      `${base}?ep=${n}` +
      `&provider=${encodeURIComponent(provider)}` +
      `&category=${encodeURIComponent(category)}` +
      `&episodeId=${encodeURIComponent(String(ep.id))}`;
    const out: EpisodeLink = {
      title: epTitle || `Episode ${n}`,
      link,
    };
    if (ep.image) out.image = String(ep.image);
    if (ep.airDate) out.description = String(ep.airDate);
    return out;
  });
};
