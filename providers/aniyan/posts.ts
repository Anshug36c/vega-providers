import { Post, ProviderContext } from "../types";
import {
  AniCard,
  cardsToPosts,
  fetchData,
  fetchHome,
} from "./an";

// Home-row filter -> key in /data/home.lists (id arrays).
const LIST_KEYS: Record<string, string> = {
  "/spotlight": "spotlight",
  "/latest": "latest_episode",
  "/trending": "trending",
  "/top-day": "top_day",
  "/top-week": "top_week",
  "/top-month": "top_month",
  "/updated-sub": "updated_sub",
  "/updated-dub": "updated_dub",
  "/new-added": "new_added",
  "/new-release": "new_release",
  "/just-completed": "just_completed",
  "/random": "random",
};

function extractCards(data: any): AniCard[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.anime)) return data.anime;
  if (Array.isArray(data.cards)) return data.cards;
  if (Array.isArray(data.results)) return data.results;
  return [];
}

/** Resolve a list of anime ids to cards (home payload + /data/cards). */
async function cardsByIds(
  providerContext: ProviderContext,
  ids: Array<number | string>,
  signal?: AbortSignal,
): Promise<AniCard[]> {
  const byId = new Map<string, AniCard>();
  const missing: string[] = [];

  try {
    const home = await fetchHome(providerContext, signal);
    for (const card of extractCards(home)) {
      if (card && card.id !== undefined && card.id !== null) byId.set(String(card.id), card);
    }
  } catch (e) {
    // fall through to /data/cards
  }

  for (const id of ids) {
    if (!byId.has(String(id))) missing.push(String(id));
  }

  // /data/cards accepts comma-separated ids (50 per request on the site).
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    try {
      const data = await fetchData(providerContext, "cards", [["ids", chunk.join(",")]], signal);
      for (const card of extractCards(data)) {
        if (card && card.id !== undefined && card.id !== null) byId.set(String(card.id), card);
      }
    } catch (e) {
      // keep going with what we have
    }
  }

  const out: AniCard[] = [];
  for (const id of ids) {
    const card = byId.get(String(id));
    if (card) out.push(card);
  }
  return out;
}

async function browsePosts(
  providerContext: ProviderContext,
  params: Array<[string, string]>,
  signal?: AbortSignal,
): Promise<Post[]> {
  const data = await fetchData(providerContext, "browse", params, signal);
  return cardsToPosts(extractCards(data));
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
  void providerValue;
  const f = String(filter || "").trim();
  const p = Math.max(1, page || 1);

  if (f.indexOf("/genre/") === 0) {
    const slug = f.slice("/genre/".length).split("/")[0].split("?")[0];
    if (!slug) return [];
    return browsePosts(
      providerContext,
      [
        ["genre", slug],
        ["page", String(p)],
      ],
      signal,
    );
  }

  const listKey = LIST_KEYS[f];
  if (listKey && p === 1) {
    const home = await fetchHome(providerContext, signal);
    const ids: Array<number | string> =
      home && home.lists && Array.isArray(home.lists[listKey]) ? home.lists[listKey] : [];
    if (!ids.length) return [];
    return cardsToPosts(await cardsByIds(providerContext, ids, signal));
  }

  // "/browse", and page>1 of any home row: page through the full catalog.
  return browsePosts(providerContext, [["page", String(p)]], signal);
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

  try {
    const posts = await browsePosts(
      providerContext,
      [
        ["view", "search"],
        ["keyword", q],
        ["page", String(p)],
      ],
      signal,
    );
    if (posts.length || p > 1) return posts;
  } catch (e) {
    // fall through to suggest
  }

  // Fallback: lightweight suggestion endpoint (first page only).
  if (p === 1) {
    try {
      const data = await fetchData(providerContext, "suggest", [["q", q]], signal);
      return cardsToPosts(extractCards(data));
    } catch (e) {
      return [];
    }
  }
  return [];
};
