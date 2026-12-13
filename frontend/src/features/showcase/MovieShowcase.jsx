import { useState } from "react";
import { Link } from "react-router";
import { useShowcase } from "./useShowcase.js";
import TrailerPlayer from "./TrailerPlayer.jsx";
import FilmPoster from "../../shared/components/FilmPoster.jsx";
export default function MovieShowcase({ query }) {
  const films = useShowcase(),
    [selected, setSelected] = useState(null);
  const film = films.find((f) => f.id === selected) ?? films[0];
  if (!film)
    return (
      <section className="catalogue-heading">
        <p className="eyebrow">Your next big-screen story</p>
        <h1>Find your next film.</h1>
        <p>Discover what’s showing at RIO in Oulu and Tampere.</p>
      </section>
    );
  const index = films.indexOf(film);
  const params = new URLSearchParams(),
    source = new URLSearchParams(query);
  for (const key of ["cityId", "date", "range", "q"])
    if (source.has(key)) params.set(key, source.get(key).slice(0, 200));
  return (
    <section className="movie-showcase" aria-label="Featured films">
      <div className="showcase-backdrop" aria-hidden="true">
        <div className="showcase-poster-wall">
          {[...films, ...films].map((f, i) => (
            <FilmPoster
              key={`${f.id}-${i}`}
              title={f.title}
              artworkUrl={f.artworkUrl}
            />
          ))}
        </div>
      </div>
      <div className="showcase-inner shell">
        <div className="showcase-heading">
          <p className="eyebrow">The RIO spotlight</p>
          <p className="showcase-count" aria-hidden="true">
            <strong>{String(index + 1).padStart(2, "0")}</strong>
            <span aria-hidden="true"> / </span>
            <span>{String(films.length).padStart(2, "0")}</span>
          </p>
        </div>
        <p className="showcase-announcement" role="status" aria-atomic="true">
          Featured film {index + 1} of {films.length}: {film.title}
        </p>
        <div className="showcase-banner">
          <button
            type="button"
            className="showcase-arrow showcase-previous"
            aria-label="Previous featured film"
            disabled={films.length < 2}
            onClick={() =>
              setSelected(films[(index - 1 + films.length) % films.length].id)
            }
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m14 5-7 7 7 7" />
            </svg>
          </button>
          <TrailerPlayer
            key={`${film.id}:${film.trailers.map((t) => t.key).join(",")}`}
            film={film}
          />
          <button
            type="button"
            className="showcase-arrow showcase-next"
            aria-label="Next featured film"
            disabled={films.length < 2}
            onClick={() => setSelected(films[(index + 1) % films.length].id)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m10 5 7 7-7 7" />
            </svg>
          </button>
        </div>
        <div className="showcase-caption">
          <div className="showcase-copy">
            <p className="showcase-kicker">
              Featured at RIO
              {film.runtimeMinutes ? ` · ${film.runtimeMinutes} min` : ""}
            </p>
            <h1>{film.title}</h1>
            <p className="showcase-description">{film.description}</p>
          </div>
          <Link
            className="check-selection-button showcase-showtimes"
            to={`/films/${film.id}${params.size ? `?${params}` : ""}`}
          >
            View showtimes <span aria-hidden="true">↗</span>
          </Link>
        </div>
        <ul className="showcase-thumbnails" aria-label="Choose a featured film">
          {films.map((f, i) => (
            <li key={f.id}>
              <button
                type="button"
                aria-pressed={f.id === film.id}
                aria-label={`Featured film ${i + 1}: ${f.title}`}
                onClick={() => setSelected(f.id)}
              >
                <span className="showcase-thumbnail-art" aria-hidden="true">
                  <FilmPoster title={f.title} artworkUrl={f.artworkUrl} />
                </span>
                <span className="showcase-thumbnail-copy">
                  <span
                    className="showcase-thumbnail-number"
                    aria-hidden="true"
                  >
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span>{f.title}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
