import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { getCities } from "../features/cinemas/services/cinemaService.js";
import { getMovies } from "../features/movies/services/movieService.js";
import BrowseFilters from "../features/screenings/components/BrowseFilters.jsx";
import { useBrowseScreenings } from "../features/screenings/hooks/useScreeningOptions.js";
import {
  readBrowseFilters,
  upcomingScreenings,
} from "../features/screenings/utils/browseFilters.js";
import FilmPoster from "../shared/components/FilmPoster.jsx";
import ReadFeedback from "../shared/components/ReadFeedback.jsx";
import { useRead } from "../shared/hooks/useRead.js";

export default function FilmsPage() {
  const [params] = useSearchParams();
  const filters = readBrowseFilters(params);
  const { cityId, dateFrom, dateTo } = filters;
  const cities = useRead(getCities),
    movies = useRead(getMovies);
  const screenings = useBrowseScreenings({ cityId, dateFrom, dateTo });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const counts = new Map();
  for (const row of upcomingScreenings(screenings.data, filters, now))
    counts.set(row.film_id, (counts.get(row.film_id) ?? 0) + 1);
  const visible = movies.data
    .filter(
      (movie) =>
        counts.has(movie.id) &&
        movie.title
          .toLocaleLowerCase()
          .includes(filters.search.toLocaleLowerCase()),
    )
    .sort((a, b) => a.title.localeCompare(b.title, "en") || a.id - b.id);
  const ready = movies.status === "ready" && screenings.status === "ready";
  const query = params.toString();
  return (
    <>
      <section className="catalogue-heading">
        <p className="eyebrow">Your next big-screen story</p>
        <h1 tabIndex={-1}>Find your next film.</h1>
        <p>Discover what’s showing at RIO in Oulu and Tampere.</p>
      </section>
      <BrowseFilters cities={cities} search />
      <section
        className="catalogue-results"
        aria-labelledby="films-heading"
        aria-busy={
          !ready && movies.status !== "error" && screenings.status !== "error"
        }
      >
        <div className="catalogue-results-heading">
          <h2 id="films-heading">On screen</h2>
          {ready && (
            <p role="status">
              {visible.length} {visible.length === 1 ? "film" : "films"}
            </p>
          )}
        </div>
        <ReadFeedback request={movies} subject="films" />
        <ReadFeedback request={screenings} subject="showtimes" />
        {ready && !visible.length && (
          <div className="empty-films">
            <h3>No matching films</h3>
            <p>Try another city or date, or change your search.</p>
          </div>
        )}
        {ready && (
          <ul className="film-grid">
            {visible.map((movie) => (
              <li key={movie.id}>
                <Link
                  className="catalogue-card"
                  data-navigation-key={`film-${movie.id}`}
                  to={`/films/${movie.id}${query ? `?${query}` : ""}`}
                >
                  <FilmPoster
                    title={movie.title}
                    artworkUrl={movie.artworkUrl}
                    className="catalogue-poster"
                  />
                  <div className="catalogue-card-body">
                    <h3>{movie.title}</h3>
                    {movie.runtimeMinutes && <p>{movie.runtimeMinutes} min</p>}
                    <span className="catalogue-card-action">
                      View showtimes <span aria-hidden="true">↗</span>
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
