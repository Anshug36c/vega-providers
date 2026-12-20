import { Post, ProviderContext } from "../types";
import {
  cardToPost,
  fetchBrowseVideosProps,
  fetchHomeProps,
  fetchSearchProps,
  fetchTrendingProps,
} from "./hm";

// Hanime.moe catalog pages are Inertia SSR documents; the rows
// below read their props (video cards / series cards).

function toPosts(items: any[]): Post[] {
  const out: Post[] = [];
  for (const item of items || []) {
    const post = cardToPost(item);
    if (post) out.push(post);
  }
  return out;
}

export const getPosts = async function ({
  filter,
  page,
  providerContext,
  signal,
}: {
  filter: string;
  page: number;
  providerValue?: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const f = String(filter || "");
  const pg = Math.max(1, page || 1);

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("?")[0];
    if (!/^[a-z0-9][a-z0-9\-]*$/.test(slug)) return [];
    try {
      const props = await fetchBrowseVideosProps(providerContext, pg, slug, signal);
      return toPosts(Array.isArray(props?.videos) ? props.videos : []);
    } catch (e) {
      return [];
    }
  }

  if (f === "/trending") {
    try {
      const props = await fetchTrendingProps(providerContext, pg, signal);
      return toPosts(Array.isArray(props?.videos) ? props.videos : []);
    } catch (e) {
      return [];
    }
  }

  if (f === "/recent") {
    try {
      const props = await fetchBrowseVideosProps(providerContext, pg, undefined, signal);
      return toPosts(Array.isArray(props?.videos) ? props.videos : []);
    } catch (e) {
      return [];
    }
  }

  if (f === "/series") {
    if (pg > 1) return [];
    try {
      const props = await fetchHomeProps(providerContext, signal);
      return toPosts(Array.isArray(props?.releases) ? props.releases : []);
    } catch (e) {
      return [];
    }
  }

  return [];
};

// Search runs on the site's own /search page props.
export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerContext,
  signal,
}: {
  searchQuery: string;
  page: number;
  providerValue?: string;
  signal?: AbortSignal;
  providerContext: ProviderContext;
}): Promise<Post[]> {
  const q = String(searchQuery || "").trim();
  if (!q) return [];
  const pg = Math.max(1, page || 1);
  try {
    const props = await fetchSearchProps(providerContext, q, pg, signal);
    return toPosts(Array.isArray(props?.videos) ? props.videos : []);
  } catch (e) {
    return [];
  }
};
