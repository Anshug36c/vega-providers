import { Post, ProviderContext } from "../types";
import { fetchSsrPosts } from "./px";

// All rows are piratexplay.cc WordPress archive pages (server-rendered
// cards, 36/page, paginated at <path>/page/<n>/). Search uses the
// site's own /?s= SSR results.
export const getPosts = async function ({
  filter,
  page,
  providerContext,
  signal,
}: {
  filter: string;
  page?: number;
  providerContext: ProviderContext;
  signal?: AbortSignal;
}): Promise<Post[]> {
  const f = String(filter || "");
  if (!f) return [];
  const pg = page && page > 0 ? page : 1;
  const clean = f.endsWith("/") ? f.slice(0, -1) : f;
  const path = pg > 1 ? `${clean}/page/${pg}/` : `${clean}/`;
  try {
    return await fetchSsrPosts(providerContext, path, signal);
  } catch (e) {
    return [];
  }
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerContext,
  signal,
}: {
  searchQuery: string;
  page?: number;
  providerContext: ProviderContext;
  signal?: AbortSignal;
}): Promise<Post[]> {
  const pg = page && page > 0 ? page : 1;
  const q = encodeURIComponent(String(searchQuery || ""));
  const path = pg > 1 ? `/?s=${q}&paged=${pg}` : `/?s=${q}`;
  try {
    return await fetchSsrPosts(providerContext, path, signal);
  } catch (e) {
    return [];
  }
};
