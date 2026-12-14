import MovieCredits from "../shared/components/MovieCredits.jsx";
import { readFilmContext } from "../features/films/services/filmNavigation.js";
import { reviewPath } from "../features/filmImports/services/importReview.js";
import { Link, useLocation } from "react-router";
import { useSession } from "../features/session/hooks/useSession.js";
import FilmList from "../features/films/components/FilmList.jsx";

export default function FilmsPage() {
  const { session } = useSession();
  const { search } = useLocation();
  const isAdmin = session?.user?.role === "administrator";

  if (!isAdmin) {
    return (
      <>
        <p className="eyebrow">RIO staff</p>
        <h1 id="page-title">Access denied</h1>
        <p>Only administrators can create or update films.</p>
        <Link className="button-link" to="/screenings">
          Back to Screenings
        </Link>
      </>
    );
  }

  return (
    <>
      <p className="eyebrow">Administration</p>
      <h1 id="page-title">Films</h1>
      <p className="intro">
        Manage film titles, runtimes, descriptions, and posters.
      </p>
      <p className="form-actions">
        <Link
          className="button-link secondary"
          to={reviewPath("/films/imports", readFilmContext(search))}
        >
          Film imports
        </Link>
        <Link className="button-link" to="/showcase">
          Choose homepage films
        </Link>
      </p>
      <FilmList />
      <MovieCredits />
    </>
  );
}
