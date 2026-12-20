import { Post, ProviderContext } from "../types";
import { fetchBrowse, mediasToPosts } from "./mr";

const ROW_SORTS: Record<string, { sort: string; formatIn?: string[] }> = {
  "/trending": { sort: "TRENDING_DESC" },
  "/popular": { sort: "POPULARITY_DESC" },
  "/top-rated": { sort: "SCORE_DESC" },
  "/recent": { sort: "START_DATE_DESC" },
  "/movies": { sort: "POPULARITY_DESC", formatIn: ["MOVIE"] },
  "/browse": { sort: "POPULARITY_DESC" },
};

export const getPosts = async function ({
  filter,
  page,
  providerValue,
  signal,
  providerContext,
}: {
  filter: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  void providerValue;
  const f = String(filter || "").trim();
  const p = Math.max(1, page || 1);

  if (f.indexOf("/genre/") === 0) {
    let genre = f.slice("/genre/".length).split("/")[0].split("?")[0];
    try {
      genre = decodeURIComponent(genre);
    } catch (e) {
      // keep raw
    }
    if (!genre) return [];
    const items = await fetchBrowse(providerContext, { page: p, sort: "POPULARITY_DESC", genre }, signal);
    return mediasToPosts(items);
  }

  const row = ROW_SORTS[f] || ROW_SORTS["/browse"];
  const items = await fetchBrowse(
    providerContext,
    { page: p, sort: row.sort, formatIn: row.formatIn },
    signal,
  );
  return mediasToPosts(items);
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  signal,
  providerContext,
}: {
  searchQuery: string;
  page: number;
  providerValue: string;
  signal: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const q = String(searchQuery || "").trim();
  if (!q) return [];
  const p = Math.max(1, page || 1);
  const items = await fetchBrowse(
    providerContext,
    { page: p, sort: "SEARCH_MATCH", search: q },
    signal,
  );
  return mediasToPosts(items);
};
