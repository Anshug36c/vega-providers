import { ProviderContext, Stream, TextTracks } from "../types";
import {
  CITIES,
  bucketForHeight,
  fetchDetail,
  fetchCitySources,
  languageName,
  parseKnLink,
  qualityHeight,
  streamHeaders,
  streamKind,
} from "./kn";

interface KnSettings {
  preferredQuality: string;
  allowedResolutions: string[];
  autoSubtitles: boolean;
}

async function readSettings(providerContext: ProviderContext): Promise<KnSettings> {
  const fallback: KnSettings = {
    preferredQuality: "auto",
    allowedResolutions: ["2160", "1080", "720", "480", "360"],
    autoSubtitles: true,
  };
  try {
    const kv: any = (providerContext as any).kvStore;
    if (!kv || typeof kv.get !== "function") return fallback;
    const [preferredQuality, allowedResolutions, autoSubtitles] = await Promise.all([
      kv.get("preferredQuality"),
      kv.get("allowedResolutions"),
      kv.get("autoSubtitles"),
    ]);
    return {
      preferredQuality:
        preferredQuality !== undefined && preferredQuality !== null
          ? String(preferredQuality)
          : fallback.preferredQuality,
      allowedResolutions: Array.isArray(allowedResolutions)
        ? allowedResolutions.map((v: any) => String(v))
        : fallback.allowedResolutions,
      autoSubtitles:
        autoSubtitles === undefined || autoSubtitles === null ? true : !!autoSubtitles,
    };
  } catch (e) {
    return fallback;
  }
}

function heightOf(stream: Stream): number | undefined {
  const h = parseInt(String(stream.quality || ""), 10);
  return isNaN(h) ? undefined : h;
}

function applySettings(streams: Stream[], settings: KnSettings): Stream[] {
  if (!streams.length) return streams;
  let filtered = streams.filter((s) => {
    const bucket = bucketForHeight(heightOf(s));
    return bucket === "auto" || settings.allowedResolutions.indexOf(bucket) !== -1;
  });
  if (!filtered.length) filtered = streams;
  if (settings.preferredQuality && settings.preferredQuality !== "auto") {
    const idx = filtered.findIndex(
      (s) => bucketForHeight(heightOf(s)) === settings.preferredQuality,
    );
    if (idx > 0) {
      const picked = filtered.splice(idx, 1)[0];
      filtered.unshift(picked);
    }
  }
  return filtered;
}

function toTextTracks(
  subtitles: Array<{ url?: string; lang?: string; language?: string }>,
  withSubtitles: boolean,
): TextTracks {
  if (!withSubtitles) return [];
  const tracks: TextTracks = [];
  const seen = new Set<string>();
  for (const s of subtitles || []) {
    if (!s || !s.url) continue;
    const uri = String(s.url);
    if (seen.has(uri)) continue;
    seen.add(uri);
    const name = languageName(String(s.language || s.lang || ""));
    const cleanUrl = uri.split(/[?#]/)[0].toLowerCase();
    tracks.push({
      title: name,
      language: name,
      type: cleanUrl.slice(-4) === ".vtt" ? "text/vtt" : "application/x-subrip",
      uri,
    });
  }
  return tracks;
}

function capCity(slug: string): string {
  return slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : slug;
}

// ---------------------------------------------------------------------------
// Movies / TV: encrypted city sources (via the site's "Astra" vidy.st server)
// ---------------------------------------------------------------------------

// Fallback detail source (1Flow TMDB proxy) for when kinora.lol is
// unreachable; normalized to the kinora detail shape consumed above.
async function fetchAltDetail(
  providerContext: ProviderContext,
  kind: string,
  id: string,
  signal?: AbortSignal,
): Promise<any | null> {
  try {
    const { axios } = providerContext;
    const res = await axios.get(`https://db.1flow.st/${kind}/${id}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
        Referer: "https://www.1flow.st/",
      },
      params: { append_to_response: "external_ids" },
      signal,
      timeout: 15000,
    });
    const j = res.data || {};
    const title = String(j.title || j.name || j.original_title || j.original_name || "");
    if (!title) return null;
    const dateStr = String(j.release_date || j.first_air_date || "");
    const seasons = Array.isArray(j.seasons)
      ? j.seasons
          .filter((s: any) => s && Number(s.season_number) > 0)
          .map((s: any) => ({ number: Number(s.season_number) || 0 }))
      : [];
    return {
      title,
      year: /^\d{4}/.test(dateStr) ? dateStr.slice(0, 4) : "",
      imdb_id: String(j.imdb_id || (j.external_ids && j.external_ids.imdb_id) || ""),
      seasons,
    };
  } catch (e) {
    return null;
  }
}

async function resolveCityStreams(
  providerContext: ProviderContext,
  parsed: ReturnType<typeof parseKnLink>,
  signal?: AbortSignal,
  withSubtitles?: boolean,
): Promise<Stream[]> {
  const kind = parsed.kind as "movie" | "tv";
  const id = parsed.id;
  const season = kind === "tv" ? parsed.season && parsed.season > 0 ? parsed.season : 1 : 1;
  const episode = kind === "tv" ? parsed.episode && parsed.episode > 0 ? parsed.episode : 1 : 1;

  let detail: any;
  try {
    detail = await fetchDetail(providerContext, kind, id, signal);
  } catch (e) {
    detail = await fetchAltDetail(providerContext, kind, id, signal);
    if (!detail) return [];
  }

  const title = String(detail.title || detail.name || detail.original_title || detail.original_name || "");
  if (!title) return [];
  let year = String(detail.year || "");
  if (!/^\d{4}/.test(year)) {
    const dateStr = String(detail.release_date || detail.date || "");
    year = /^\d{4}/.test(dateStr) ? dateStr.slice(0, 4) : "";
  } else {
    year = year.slice(0, 4);
  }
  const imdbId = String(detail.imdb_id || "");

  const params: Array<[string, string]> = [
    // The player double-encodes the title (encodeURIComponent + fetch param
    // encoding); mirror it — verified accepted by the API.
    ["title", encodeURIComponent(title)],
    ["mediaType", kind],
  ];
  if (year) params.push(["year", year]);
  if (kind === "tv") {
    const totalSeasons = Array.isArray(detail.seasons)
      ? detail.seasons.filter((s: any) => s && typeof s.number === "number" && s.number > 0).length
      : 0;
    if (totalSeasons > 0) params.push(["totalSeasons", String(totalSeasons)]);
    params.push(["episodeId", String(episode)]);
    params.push(["seasonId", String(season)]);
  } else {
    params.push(["episodeId", "1"]);
    params.push(["seasonId", "1"]);
  }
  params.push(["tmdbId", String(id)]);
  params.push(["imdbId", imdbId]);

  // Try city pairs in the player order; stop at the first pair that
  // yields sources so playback starts fast.
  const pairs: string[][] = [];
  for (let i = 0; i < CITIES.length; i += 2) {
    pairs.push(CITIES.slice(i, i + 2).map((c) => c.slug));
  }

  const headers = streamHeaders();
  const allStreams: Stream[] = [];
  const seen = new Set<string>();
  const cdnKeys = new Set<string>();
  let pairsWithSources = 0;
  let pairsTried = 0;
  for (const pair of pairs) {
    // Collect from several city pairs/CDNs (not just the first): if one
    // CDN (e.g. goldenkite.top) is unreachable, others (warmsquare.top,
    // limtx454mso.com, majorplay.net) remain playable in-app.
    if (pairsTried >= 6) break;
    if (pairsWithSources >= 2 && cdnKeys.size >= 2) break;
    pairsTried++;
    const results = await Promise.all(
      pair.map((slug) => fetchCitySources(providerContext, slug, params, String(id), signal)),
    );
    let addedThisPair = 0;
    for (let i = 0; i < pair.length; i++) {
      const data = results[i];
      if (!data || !data.sources || !data.sources.length) continue;
      const subs = toTextTracks(data.subtitles, withSubtitles !== false);
      // Sort this city's sources best-first.
      const sorted = [...data.sources].sort(
        (a, b) => (qualityHeight(b.quality) || 0) - (qualityHeight(a.quality) || 0),
      );
      for (const src of sorted) {
        if (!src || !src.url) continue;
        const url = String(src.url);
        if (seen.has(url)) continue;
        seen.add(url);
        const h = qualityHeight(src.quality);
        const stream: Stream = {
          server: capCity(pair[i]),
          link: url,
          type: streamKind(url),
          quality: h ? bucketForHeight(h) : undefined,
          headers,
        };
        if (subs.length) stream.subtitles = subs;
        allStreams.push(stream);
        addedThisPair++;
        try {
          const host = new URL(url).host;
          cdnKeys.add(host.split(".").slice(-2).join("."));
        } catch (e) {}
      }
    }
    if (addedThisPair > 0) pairsWithSources++;
  }
  return allStreams;
}

export const getStream = async function ({
  link,
  type,
  signal,
  providerContext,
  isDownload,
}: {
  link: string;
  type: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
  isDownload?: boolean;
}): Promise<Stream[]> {
  void type;
  void isDownload;
  const settings = await readSettings(providerContext);
  const parsed = parseKnLink(link);
  if (!parsed.kind || !parsed.id) return [];

  const streams = await resolveCityStreams(providerContext, parsed, signal, settings.autoSubtitles);
  if (!streams.length) return [];
  return applySettings(streams, settings);
};
