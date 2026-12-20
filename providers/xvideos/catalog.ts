// Catalog rows for Xvideos.com.
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/new"            -> /new/<page> (newest videos)
//   "/best"           -> /best (monthly best; single page)
//   "/genre/<slug>"   -> /tags/<slug>[/<page>] (tag/category)

export const catalog = [
  { title: "Newest Videos", filter: "/new" },
  { title: "Best This Month", filter: "/best" },
];

export const genres = [
  { title: "Masturbation", filter: "/genre/masturbation" },
  { title: "Amateur", filter: "/genre/amateur" },
  { title: "Anal", filter: "/genre/anal" },
  { title: "Asian", filter: "/genre/asian" },
  { title: "Blowjob", filter: "/genre/blowjob" },
  { title: "Creampie", filter: "/genre/creampie" },
  { title: "Hardcore", filter: "/genre/hardcore" },
  { title: "Interracial", filter: "/genre/interracial" },
  { title: "Japanese", filter: "/genre/japanese" },
  { title: "Latina", filter: "/genre/latina" },
  { title: "Lesbian", filter: "/genre/lesbian" },
  { title: "MILF", filter: "/genre/milf" },
  { title: "Pussy", filter: "/genre/pussy" },
  { title: "Solo", filter: "/genre/solo" },
  { title: "Squirt", filter: "/genre/squirt" },
];
