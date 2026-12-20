// Catalog rows for UPornia.com (TubeCorp API).
//
// Filters are opaque to the Vega app; posts.ts interprets them:
//   "/latest"          -> videos2 sort=latest-updates
//   "/popular"         -> videos2 sort=most-popular
//   "/toprated"        -> videos2 sort=top-rated
//   "/genre/<dir>"     -> videos2 section=categories, object_id=<dir>

export const catalog = [
  { title: "Latest Videos", filter: "/latest" },
  { title: "Most Popular", filter: "/popular" },
  { title: "Top Rated", filter: "/toprated" },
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
  { title: "Big Tits", filter: "/genre/big-tits" },
  { title: "Group Sex", filter: "/genre/group-sex" },
  { title: "Big Ass", filter: "/genre/big-butt" },
];
