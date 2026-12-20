// Catalog rows for Vumeto.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/trending"              -> vumeto.live /api/trending?window=week
//   "/home/movies|series|anime"   -> vumeto.live /api/home, kind-filtered
//   "/catalog/movies|series|anime"-> vumeto.live /catalog.json, kind-filtered
//   "/genre/<slug>"          -> TMDB proxy discover (movie+tv merged)
//
// The native home/catalog lists are fixed-size sets with no pagination,
// so those rows only ever yield page 1.

export const catalog = [
  { title: "Trending Now", filter: "/trending" },
  { title: "Movies", filter: "/home/movies" },
  { title: "TV Shows", filter: "/home/series" },
  { title: "Anime", filter: "/home/anime" },
  { title: "Popular Movies", filter: "/catalog/movies" },
  { title: "Popular Series", filter: "/catalog/series" },
  { title: "Popular Anime", filter: "/catalog/anime" },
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
