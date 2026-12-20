import { Info, ProviderContext } from "../types";
import {
  cleanText,
  dedupePlayableFiles,
  detailsUrl,
  fetchMetadata,
  inferHeight,
  isSeriesItem,
  parseIdentifier,
  thumbUrl,
  toText,
} from "./ia";

function extractImdbId(metadata: Record<string, any>, rawDescription: string): string {
  const candidates = [
    toText(metadata["imdb-id"]),
    toText(metadata["imdb_id"]),
    toText(metadata["external-identifier"]),
    rawDescription || "",
  ];
  for (const c of candidates) {
    const m = c.match(/tt\d{7,}/);
    if (m) return m[0];
  }
  return "";
}

function subjectTags(metadata: Record<string, any>): string[] {
  const raw = toText(metadata.subject);
  if (!raw) return [];
  const tags = raw
    .split(";")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  return tags.slice(0, 12);
}

export const getMeta = async function ({
  link,
  providerContext,
}: {
  link: string;
  providerContext: ProviderContext;
}): Promise<Info> {
  const identifier = parseIdentifier(link);
  if (!identifier) {
    throw new Error(`Internet Archive: could not parse identifier from link "${link}"`);
  }

  const { metadata, files } = await fetchMetadata(providerContext, identifier);
  const rawDescription = toText(metadata.description);
  const synopsis = cleanText(rawDescription);
  const title = toText(metadata.title).trim() || identifier;

  const director = toText(metadata.director).trim();
  const creator = toText(metadata.creator).trim();
  const cast = director ? [director] : creator ? [creator] : undefined;

  const series = isSeriesItem(files);
  const playable = dedupePlayableFiles(files);

  let linkList: Info["linkList"] = [];
  if (series) {
    // Episode files are fetched on demand by episodes.ts.
    linkList = [{ title: "Episodes", episodesLink: detailsUrl(identifier) }];
  } else if (playable.length) {
    const best = playable[0];
    const bestHeight = inferHeight(best);
    linkList = [
      {
        title: "Movie",
        quality: bestHeight ? `${bestHeight}p` : undefined,
        directLinks: [
          {
            title: "Play Movie",
            // Details URL: getStream parses the identifier back out and
            // returns every encode of this item as selectable servers.
            link: detailsUrl(identifier),
            type: "movie",
          },
        ],
      },
    ];
  }

  const info: Info = {
    title,
    synopsis: synopsis || "No description available for this Internet Archive item.",
    image: thumbUrl(identifier),
    imdbId: extractImdbId(metadata, rawDescription),
    type: series ? "series" : "movie",
    tags: subjectTags(metadata),
    cast,
    linkList,
    webUrl: detailsUrl(identifier),
  };
  return info;
};
