// Catalog rows for Stellar.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/en/trending/movie|tv"      -> stellar.rip SSR page
//   "/en/movie/popular|top-rated"-> stellar.rip SSR page
//   "/en/tv/popular"             -> stellar.rip SSR page
//   "/en/4k-contents"            -> stellar.rip SSR page
//   "/genre/<slug>"              -> TMDB proxy discover (movie+tv merged)
//
// Note: stellar.rip's SSR list pages always render page 1 (their
// pagination goes through the Turnstile-gated API), so posts.ts
// returns rows for page 1 only on stellar paths.

export const catalog = [
  { title: "Trending Movies", filter: "/en/trending/movie" },
  { title: "Trending TV Shows", filter: "/en/trending/tv" },
  { title: "Popular Movies", filter: "/en/movie/popular" },
  { title: "Popular TV Shows", filter: "/en/tv/popular" },
  { title: "Top Rated Movies", filter: "/en/movie/top-rated" },
  { title: "4K Ultra HD", filter: "/en/4k-contents" },
];

export const genres = [
  { title: "Action", filter: "/genre/action" },
  { title: "Adventure", filter: "/genre/adventure" },
  { title: "Animation", filter: "/genre/animation" },
  { title: "Comedy", filter: "/genre/comedy" },
  { title: "Crime", filter: "/genre/crime" },
  { title: "Documentary", filter: "/genre/documentary" },
  { title: "Drama", filter: "/genre/drama" },
  { title: "Family", filter: "/genre/family" },
  { title: "Fantasy", filter: "/genre/fantasy" },
  { title: "Horror", filter: "/genre/horror" },
  { title: "Mystery", filter: "/genre/mystery" },
  { title: "Romance", filter: "/genre/romance" },
  { title: "Science Fiction", filter: "/genre/science-fiction" },
  { title: "Thriller", filter: "/genre/thriller" },
  { title: "Western", filter: "/genre/western" },
];
