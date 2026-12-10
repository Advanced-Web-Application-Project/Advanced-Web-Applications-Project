import { apiGet } from "../../../shared/services/apiClient.js";

function readMovie(movie) {
  if (
    !movie ||
    !Number.isInteger(movie.id) ||
    movie.id < 1 ||
    typeof movie.title !== "string" ||
    !movie.title.trim() ||
    (movie.description !== null && typeof movie.description !== "string")
  )
    throw new Error("Unexpected movie data");
  return {
    id: movie.id,
    title: movie.title,
    description: movie.description,
    runtimeMinutes:
      Number.isInteger(movie.runtime_minutes) && movie.runtime_minutes > 0
        ? movie.runtime_minutes
        : null,
    ...(typeof movie.artwork_url === "string" &&
    /^\/api\/media\/posters\/(?:tmdb-)?[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(
      movie.artwork_url,
    )
      ? { artworkUrl: movie.artwork_url }
      : {}),
  };
}

export async function getMovie(id, { signal } = {}) {
  const movie = readMovie(await apiGet(`/films/${id}`, { signal }));
  if (movie.id !== id) throw new Error("Unexpected movie identity");
  return movie;
}

export async function getMovies({ signal } = {}) {
  const movies = await apiGet("/films", { signal });
  if (!Array.isArray(movies)) throw new Error("Unexpected movie data");
  return movies.map(readMovie);
}
