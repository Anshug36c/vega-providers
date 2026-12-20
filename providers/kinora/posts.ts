import { Post, ProviderContext } from "../types";
import { KinCard, cardToPost, fetchBrowse, fetchSearch } from "./kn";

// TMDB genre ids differ between movie and TV catalogs for some genres.
const GENRE_IDS: Record<string, { movie: string; tv: string }> = {
  action: { movie: "28", tv: "10759" },
  adventure: { movie: "12", tv: "10759" },
  animation: { movie: "16", tv: "16" },
  comedy: { movie: "35", tv: "35" },
  crime: { movie: "80", tv: "80" },
  documentary: { movie: "99", tv: "99" },
  drama: { movie: "18", tv: "18" },
  family: { movie: "10751", tv: "10751" },
  fantasy: { movie: "14", tv: "10765" },
  horror: { movie: "27", tv: "27" },
  mystery: { movie: "9648", tv: "9648" },
  romance: { movie: "10749", tv: "10749" },
  "science-fiction": { movie: "878", tv: "10765" },
  thriller: { movie: "53", tv: "53" },
  western: { movie: "37", tv: "37" },
};

function toPosts(items: KinCard[], fallbackType?: string): Post[] {
  const posts: Post[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const post = cardToPost(item, fallbackType);
    if (!post || seen.has(post.link)) continue;
    seen.add(post.link);
    posts.push(post);
  }
  return posts;
}

function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}

/** Parse "/discover/movie?genre=28" style filters. Only genre is forwarded. */
function parseDiscoverFilter(filter: string): { type: string; extra: Array<[string, string]> } {
  const [pathPart, queryPart] = String(filter || "").split("?");
  const segments = pathPart.split("/").filter((p) => p.length > 0);
  const type = segments[1] === "tv" ? "tv" : "movie";
  const extra: Array<[string, string]> = [];
  if (queryPart) {
    for (const pair of queryPart.split("&")) {
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const k = pair.slice(0, eq);
      const v = pair.slice(eq + 1);
      if (k === "genre" && /^\d+$/.test(v)) extra.push(["with_genres", v]);
    }
  }
  return { type, extra };
}

function genreOf(extra: Array<[string, string]>): string {
  const hit = extra.find(([k]) => k === "with_genres");
  return hit ? hit[1] : "";
}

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
  const f = String(filter || "").trim();
  void providerValue;
  const p = Math.max(1, page || 1);

  if (f === "/trending") {
    const [movies, shows] = await Promise.all([
      fetchBrowse(providerContext, "movie", "", "popular", p, signal).catch(() => [] as KinCard[]),
      fetchBrowse(providerContext, "tv", "", "popular", p, signal).catch(() => [] as KinCard[]),
    ]);
    return toPosts(interleave(movies, shows));
  }

  if (f === "/top/movie" || f === "/top/tv") {
    const type = f === "/top/tv" ? "tv" : "movie";
    return toPosts(await fetchBrowse(providerContext, type, "", "top", p, signal), type);
  }

  if (f === "/anime") {
    return toPosts(await fetchBrowse(providerContext, "anime", "", "popular", p, signal), "tv");
  }

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("/")[0];
    const ids = GENRE_IDS[slug];
    if (!ids) return toPosts(await fetchBrowse(providerContext, "movie", "", "popular", p, signal), "movie");
    const [movies, shows] = await Promise.all([
      fetchBrowse(providerContext, "movie", ids.movie, "popular", p, signal).catch(() => [] as KinCard[]),
      fetchBrowse(providerContext, "tv", ids.tv, "popular", p, signal).catch(() => [] as KinCard[]),
    ]);
    return toPosts(interleave(movies, shows));
  }

  const { type, extra } = parseDiscoverFilter(f);
  return toPosts(await fetchBrowse(providerContext, type, genreOf(extra), "popular", p, signal), type);
};

export const getSearchPosts = async function ({
  searchQuery,
  page,
  providerValue,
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
  void page;
  void providerValue;

  const items = await fetchSearch(providerContext, q, signal).catch(() => [] as KinCard[]);
  return toPosts(
    items.filter((it) => it.type === "movie" || it.type === "tv"),
  );
};
