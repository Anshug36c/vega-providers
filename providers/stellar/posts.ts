import { Post, ProviderContext } from "../types";
import {
  GENRE_IDS,
  TmdbCard,
  cardToPost,
  fetchDiscover,
  fetchSearch,
  fetchSsrPosts,
} from "./st";

// Stellar SSR list pages ignore ?page= (pagination is client-side via
// the Turnstile-gated API), so stellar rows only ever yield page 1.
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

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("?")[0];
    const ids = GENRE_IDS[slug];
    if (!ids) return [];
    const pg = Math.max(1, page || 1);
    const [movies, shows] = await Promise.all([
      fetchDiscover(providerContext, "movie", ids.movie, pg, signal).catch(() => [] as TmdbCard[]),
      fetchDiscover(providerContext, "tv", ids.tv, pg, signal).catch(() => [] as TmdbCard[]),
    ]);
    const out: Post[] = [];
    const n = Math.max(movies.length, shows.length);
    for (let i = 0; i < n; i++) {
      const m = movies[i] && cardToPost(movies[i], "movie");
      if (m) out.push(m);
      const t = shows[i] && cardToPost(shows[i], "tv");
      if (t) out.push(t);
    }
    return out;
  }

  if (page && page > 1) return [];
  const path = f.indexOf("/en/") === 0 ? f : `/en${f.indexOf("/") === 0 ? f : `/${f}`}`;
  try {
    return await fetchSsrPosts(providerContext, path, signal);
  } catch (e) {
    return [];
  }
};

// stellar.rip's SSR search page is an empty shell (results load via the
// Turnstile-gated API), so search runs on the keyless TMDB proxy and
// links back to stellar detail URLs by TMDB id.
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
  let results: TmdbCard[];
  try {
    results = await fetchSearch(providerContext, q, Math.max(1, page || 1), signal);
  } catch (e) {
    return [];
  }
  const out: Post[] = [];
  for (const card of results) {
    const kind = card && card.media_type;
    if (kind !== "movie" && kind !== "tv") continue;
    const post = cardToPost(card, kind);
    if (post) out.push(post);
  }
  return out;
};
