// Catalog rows for Hanime.moe.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/trending"      -> /trending?page=N props.videos
//   "/recent"        -> /browse/videos?sort=recent&page=N props.videos
//   "/series"        -> home props.releases (series, single page)
//   "/genre/<slug>"  -> /browse/videos?tags=<slug>&page=N props.videos

export const catalog = [
  { title: "Trending Now", filter: "/trending" },
  { title: "Latest Videos", filter: "/recent" },
  { title: "Series", filter: "/series" },
];

// The site's own most-populated tags (from its nav tag list).
export const genres = [
  { title: "Blow Job", filter: "/genre/blow-job" },
  { title: "HD", filter: "/genre/hd" },
  { title: "Creampie", filter: "/genre/creampie" },
  { title: "Censored", filter: "/genre/censored" },
  { title: "Plot", filter: "/genre/plot" },
  { title: "Big Boobs", filter: "/genre/big-boobs" },
  { title: "School Girl", filter: "/genre/school-girl" },
  { title: "Facial", filter: "/genre/facial" },
  { title: "Anal", filter: "/genre/anal" },
  { title: "Virgin", filter: "/genre/virgin" },
  { title: "Boob Job", filter: "/genre/boob-job" },
  { title: "Bondage", filter: "/genre/bondage" },
  { title: "Hand Job", filter: "/genre/hand-job" },
  { title: "Toys", filter: "/genre/toys" },
  { title: "Public Sex", filter: "/genre/public-sex" },
];
