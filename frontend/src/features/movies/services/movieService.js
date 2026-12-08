import { apiGet } from "../../../shared/services/apiClient.js";

export async function getMovie(id, { signal } = {}) {
  const movie = await apiGet(`/films/${id}`, { signal });
  if (
    !movie ||
    movie.id !== id ||
    typeof movie.title !== "string" ||
    !movie.title.trim() ||
    (movie.description !== null && typeof movie.description !== "string")
  )
    throw new Error("Unexpected movie data");
  return {
    id: movie.id,
    title: movie.title,
    description: movie.description,
    ...(typeof movie.artwork_url === "string" &&
    /^\/api\/media\/posters\/(?:tmdb-)?[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(
      movie.artwork_url,
    )
      ? { artworkUrl: movie.artwork_url }
      : {}),
  };
}
