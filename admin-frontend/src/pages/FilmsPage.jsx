import { Link, useParams, useLocation } from "react-router";
import { useSession } from "../features/session/hooks/useSession.js";
import {
  FilmList,
  FilmEditor,
} from "../features/films/components/FilmAdministration.jsx";
export default function FilmsPage() {
  const { session } = useSession(),
    { filmId } = useParams(),
    location = useLocation();
  if (session?.user?.role !== "administrator")
    return (
      <>
        <h1 id="page-title" tabIndex={-1}>
          Access denied
        </h1>
        <p>Only administrators can maintain films.</p>
        <Link to="/screenings">Back to Screenings</Link>
      </>
    );
  return (
    <>
      <p className="eyebrow">Administration</p>
      <h1 id="page-title" tabIndex={-1}>
        {filmId === "new" ? "Add film" : filmId ? "Edit film" : "Films"}
      </h1>
      {location.state?.filmCreated && <p role="status">Film created.</p>}
      {filmId ? <FilmEditor key={filmId} id={filmId} /> : <FilmList />}
    </>
  );
}
