import { Post, ProviderContext } from "../types";
import {
  DEFAULT_QUERY,
  DEFAULT_SORT,
  detailsUrl,
  searchArchiveOrg,
  thumbUrl,
} from "./ia";

function docToPost(doc: any): Post | null {
  const identifier = doc && doc.identifier ? String(doc.identifier) : "";
  if (!identifier) return null;
  const post: Post = {
    title: doc.title ? String(doc.title) : identifier,
    link: detailsUrl(identifier),
    image: thumbUrl(identifier),
  };
  if (doc.year !== undefined && doc.year !== null && String(doc.year).trim() !== "") {
    post.tag = String(doc.year);
  }
  return post;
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
  const parts = String(filter || "").split("||");
  const query = (parts[0] || "").trim() || DEFAULT_QUERY;
  const sort = (parts[1] || "").trim() || DEFAULT_SORT;
  const docs = await searchArchiveOrg(providerContext, query, page, sort, signal);
  const posts: Post[] = [];
  for (const doc of docs) {
    const post = docToPost(doc);
    if (post) posts.push(post);
  }
  return posts;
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
  // Strip Lucene syntax from user input so a query can't break (or inject
  // into) the advancedsearch query, then search title/description words.
  // Free-text `q` alone matches too much noise; title/description keeps
  // results recognisable, sorted by popularity.
  const words = String(searchQuery || "")
    .replace(/[^a-zA-Z0-9\s'-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 12);
  if (!words.length) return [];

  const joined = words.join(" ");
  const query = `mediatype:(movies) AND (title:(${joined}) OR description:(${joined}))`;
  const docs = await searchArchiveOrg(providerContext, query, page, "downloads desc", signal);
  const posts: Post[] = [];
  for (const doc of docs) {
    const post = docToPost(doc);
    if (post) posts.push(post);
  }
  return posts;
};
