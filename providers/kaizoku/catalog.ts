// Catalog rows for Kaizoku.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/cat/<endpoint>/<kind>"  -> GET /api/catalog/<endpoint>?kind=...&page=...
//   "/genre/anime/<Name>"     -> discover?kind=anime&genres=<Name>&sort=TRENDING_DESC
//   "/genre/movie/<tmdbId>"   -> discover?kind=movie&genreId=<tmdbId>
//   "/genre/tv/<tmdbId>"      -> discover?kind=tv&genreId=<tmdbId>

export const catalog = [
  { title: "Trending Anime", filter: "/cat/trending/anime" },
  { title: "Popular Anime", filter: "/cat/popular/anime" },
  { title: "Airing Anime", filter: "/cat/airing/anime" },
  { title: "Trending Movies", filter: "/cat/trending/movie" },
  { title: "Popular Movies", filter: "/cat/popular/movie" },
  { title: "Top Rated Movies", filter: "/cat/top-rated/movie" },
  { title: "Trending TV Shows", filter: "/cat/trending/tv" },
  { title: "Popular TV Shows", filter: "/cat/popular/tv" },
  { title: "Top Rated TV Shows", filter: "/cat/top-rated/tv" },
];

export const genres = [
  { title: "[Anime] Action", filter: "/genre/anime/Action" },
  { title: "[Anime] Adventure", filter: "/genre/anime/Adventure" },
  { title: "[Anime] Comedy", filter: "/genre/anime/Comedy" },
  { title: "[Anime] Drama", filter: "/genre/anime/Drama" },
  { title: "[Anime] Fantasy", filter: "/genre/anime/Fantasy" },
  { title: "[Anime] Horror", filter: "/genre/anime/Horror" },
  { title: "[Anime] Mystery", filter: "/genre/anime/Mystery" },
  { title: "[Anime] Romance", filter: "/genre/anime/Romance" },
  { title: "[Anime] Sci-Fi", filter: "/genre/anime/Sci-Fi" },
  { title: "[Anime] Sports", filter: "/genre/anime/Sports" },
  { title: "[Anime] Supernatural", filter: "/genre/anime/Supernatural" },
  { title: "[Anime] Thriller", filter: "/genre/anime/Thriller" },
  { title: "[Movies] Action", filter: "/genre/movie/28" },
  { title: "[Movies] Adventure", filter: "/genre/movie/12" },
  { title: "[Movies] Animation", filter: "/genre/movie/16" },
  { title: "[Movies] Comedy", filter: "/genre/movie/35" },
  { title: "[Movies] Crime", filter: "/genre/movie/80" },
  { title: "[Movies] Drama", filter: "/genre/movie/18" },
  { title: "[Movies] Fantasy", filter: "/genre/movie/14" },
  { title: "[Movies] Horror", filter: "/genre/movie/27" },
  { title: "[Movies] Mystery", filter: "/genre/movie/9648" },
  { title: "[Movies] Romance", filter: "/genre/movie/10749" },
  { title: "[Movies] Sci-Fi", filter: "/genre/movie/878" },
  { title: "[Movies] Thriller", filter: "/genre/movie/53" },
  { title: "[TV] Action & Adventure", filter: "/genre/tv/10759" },
  { title: "[TV] Animation", filter: "/genre/tv/16" },
  { title: "[TV] Comedy", filter: "/genre/tv/35" },
  { title: "[TV] Crime", filter: "/genre/tv/80" },
  { title: "[TV] Drama", filter: "/genre/tv/18" },
  { title: "[TV] Mystery", filter: "/genre/tv/9648" },
  { title: "[TV] Sci-Fi & Fantasy", filter: "/genre/tv/10765" },
  { title: "[TV] Western", filter: "/genre/tv/37" },
];
