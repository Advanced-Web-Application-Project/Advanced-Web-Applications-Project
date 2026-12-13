import { apiRequest } from "../../shared/services/apiClient.js";
export function readShowcase(data) {
  if (
    !Array.isArray(data?.films) ||
    data.films.length > 5 ||
    typeof data.pending !== "boolean" ||
    new Set(data.films.map((f) => f.id)).size !== data.films.length
  )
    throw Error("Invalid showcase");
  for (const f of data.films) {
    if (
      !Number.isInteger(f.id) ||
      f.id < 1 ||
      f.id > 2147483647 ||
      typeof f.title !== "string" ||
      !f.title.trim() ||
      (f.runtimeMinutes !== null &&
        (!Number.isInteger(f.runtimeMinutes) ||
          f.runtimeMinutes < 1 ||
          f.runtimeMinutes > 1000)) ||
      (f.description !== null && typeof f.description !== "string") ||
      !Array.isArray(f.trailers) ||
      f.trailers.length > 3 ||
      f.trailers.some(
        (t) =>
          t.provider !== "youtube" ||
          !/^[A-Za-z0-9_-]{11}$/.test(t.key) ||
          typeof t.name !== "string",
      )
    )
      throw Error("Invalid showcase film");
    if (
      f.artworkUrl !== null &&
      !/^\/api\/media\/posters\/(?:tmdb-)?[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(
        f.artworkUrl,
      )
    )
      throw Error("Invalid showcase artwork");
  }
  return data;
}
export const getShowcase = async (signal) =>
  readShowcase(await apiRequest("/showcase", { signal, cache: "no-store" }));
