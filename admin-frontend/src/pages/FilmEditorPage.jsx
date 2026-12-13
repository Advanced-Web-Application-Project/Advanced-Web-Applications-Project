import { Link, useLocation, useParams } from "react-router";
import { useSession } from "../features/session/hooks/useSession.js";
import FilmEditor from "../features/films/components/FilmEditor.jsx";
import ProgrammeLifecycle from "../features/programme/ProgrammeLifecycle.jsx";
import {
  filmPath,
  readFilmContext,
} from "../features/films/services/filmNavigation.js";
export default function FilmEditorPage() {
  const { session } = useSession(),
    { filmId: rawId } = useParams(),
    { search } = useLocation();
  const context = readFilmContext(search),
    editing = rawId !== undefined;
  const valid =
    !editing || (/^[1-9]\d*$/.test(rawId) && Number(rawId) <= 2147483647);
  const allowed = session.user.role === "administrator";
  return (
    <>
      <p className="eyebrow">Administration</p>
      <h1 id="page-title">
        {!allowed
          ? "Access denied"
          : !valid
            ? "Invalid film address"
            : editing
              ? "Edit film"
              : "Create film"}
      </h1>
      <div className="form-actions">
        <Link
          className="button-link secondary"
          to={filmPath("/films", context)}
        >
          Back to films
        </Link>
        {context.returnTo && (
          <Link className="button-link secondary" to={context.returnTo}>
            Return to scheduling
          </Link>
        )}
      </div>
      {!allowed ? (
        <p>Only administrators can create or update films.</p>
      ) : !valid ? (
        <p>Choose a film from the catalogue.</p>
      ) : (
        <FilmEditor
          key={rawId ?? "new"}
          filmId={editing ? Number(rawId) : null}
          context={context}
        />
      )}
      {allowed && valid && editing && (
        <ProgrammeLifecycle key={rawId} entity="film" id={Number(rawId)} />
      )}
    </>
  );
}
