// Catalog rows for Mapple.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/movie/popular|top-rated"   -> mapple.fun SSR page (flight data)
//   "/tv/popular|top-rated"      -> mapple.fun SSR page (flight data)
//   "/tv/discover?..."           -> mapple.fun SSR discover page
//   "/genre/<slug>"              -> TMDB proxy discover (movie+tv merged)
//
// Mapple's SSR list pages always render page 1 (?page= is ignored),
// so posts.ts returns rows for page 1 only on mapple paths.

export const catalog = [
  { title: "Popular Movies", filter: "/movie/popular" },
  { title: "Top Rated Movies", filter: "/movie/top-rated" },
  { title: "Popular TV Shows", filter: "/tv/popular" },
  { title: "Top Rated TV Shows", filter: "/tv/top-rated" },
  {
    title: "Anime",
    filter:
      "/tv/discover?with_genres=16&with_original_language=ja&sort_by=popularity.desc",
  },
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
