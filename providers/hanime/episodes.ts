import { EpisodeLink, ProviderContext } from "../types";
import { absUrl, fetchSeriesProps, parseHmLink, videoLink } from "./hm";

// url is the series link emitted by meta.ts:
//   https://hanime.moe/series/<slug>
// Episode data comes from that page's `videos` props.
export const getEpisodes = async function ({
  url,
  providerContext,
}: {
  url: string;
  providerValue?: string;
  providerContext: ProviderContext;
}): Promise<EpisodeLink[]> {
  const parsed = parseHmLink(url);
  if (!parsed.slug) return [];

  let props: any;
  try {
    props = await fetchSeriesProps(providerContext, parsed.slug);
  } catch (e) {
    return [];
  }

  const videos: any[] = Array.isArray(props?.videos) ? props.videos : [];
  const sorted = videos
    .filter((v: any) => v && v.slug)
    .sort((a: any, b: any) => (Number(a.number) || 0) - (Number(b.number) || 0));

  const out: EpisodeLink[] = [];
  for (const v of sorted) {
    const n = Number(v.number) || 0;
    const base = String(v.title || "").trim() || `Episode ${n}`;
    out.push({
      title: n > 0 && base.indexOf(String(n)) !== 0 ? `Episode ${n}: ${base}` : base,
      link: videoLink(String(v.slug)),
      image: absUrl(v.thumbnail) || absUrl(v.poster) || undefined,
    });
  }
  return out;
};
