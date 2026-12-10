import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { useId, useState } from "react";
import { useMovieDetails } from "../hooks/useMovieDetails.js";

export default function MovieDetails({ filmId, standalone = false }) {
  const { status, movie, retry } = useMovieDetails(filmId);
  const id = useId();
  const [expandedFilm, setExpandedFilm] = useState(null);
  const expanded = expandedFilm === filmId;
  const Title = standalone ? "h1" : "h4";
  return (
    <section
      className={
        standalone ? "film-detail-page" : "movie-details selection-summary"
      }
      aria-labelledby={id}
    >
      {!standalone && <h3 id={id}>Movie details</h3>}
      {standalone && status !== "ready" && (
        <h1 id={id} tabIndex={-1}>
          Film details
        </h1>
      )}
      {status === "loading" && <p role="status">Loading movie details…</p>}
      {status === "error" && (
        <>
          <p role="alert">
            We couldn’t load movie details. You can still choose a showtime.
          </p>
          <button type="button" className="retry-button" onClick={retry}>
            Retry movie details
          </button>
        </>
      )}
      {status === "ready" && (
        <div className="movie-film-card">
          <FilmPoster
            title={movie.title}
            artworkUrl={movie.artworkUrl}
            className="movie-poster"
          />
          <div className="movie-film-card-body">
            <Title
              id={standalone ? id : undefined}
              tabIndex={standalone ? -1 : undefined}
            >
              {movie.title}
            </Title>
            {movie.runtimeMinutes && (
              <p className="film-runtime">{movie.runtimeMinutes} min</p>
            )}
            <p
              id={`${id}-description`}
              className={`movie-description${expanded ? "" : " is-collapsed"}`}
            >
              {movie.description?.trim() ||
                "No description is available for this movie yet."}
            </p>
            {movie.description?.trim() && (
              <button
                type="button"
                className="retry-button"
                aria-expanded={expanded}
                aria-controls={`${id}-description`}
                onClick={() => setExpandedFilm(expanded ? null : filmId)}
              >
                {expanded ? "Show less" : "Read full description"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
