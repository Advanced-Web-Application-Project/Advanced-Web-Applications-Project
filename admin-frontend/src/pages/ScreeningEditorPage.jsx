import { Link, useLocation, useParams, useNavigate } from "react-router";
import { useSession } from "../features/session/hooks/useSession.js";
import ScreeningForm from "../features/screenings/components/ScreeningForm.jsx";
import { safeReturnPath } from "../routes/returnPath.js";

export default function ScreeningEditorPage() {
  const { session } = useSession();
  const navigate = useNavigate();
  const { screeningId } = useParams();
  const { search } = useLocation();
  const editing = screeningId !== undefined;
  const valid =
    !editing ||
    (/^[1-9]\d*$/.test(screeningId) && Number(screeningId) <= 2147483647);
  const back = safeReturnPath(
    (editing && valid ? `/screenings/${screeningId}` : "/screenings") + search,
  );
  const allowed = session.user.role === "administrator";
  return (
    <>
      <p className="eyebrow">Administration</p>
      <h1 id="page-title" tabIndex={-1}>
        {!allowed
          ? "Access denied"
          : !valid
            ? "Invalid screening address"
            : editing
              ? "Edit screening"
              : "Create screening"}
      </h1>
      <Link className="button-link secondary" to={back}>
        Back to {editing && valid ? "screening" : "screenings"}
      </Link>
      {!allowed ? (
        <p>Only administrators can create or edit screenings.</p>
      ) : !valid ? (
        <p>Choose a screening from the list.</p>
      ) : (
        <ScreeningForm
          key={screeningId ?? "new"}
          standalone
          screeningId={editing ? Number(screeningId) : null}
          returnPath={back}
          onReview={(form) =>
            navigate(
              safeReturnPath(
                "/screenings?" +
                  new URLSearchParams({
                    cityId: form.cityId,
                    screenId: form.screenId,
                    dateFrom: form.localStart.slice(0, 10),
                    dateTo: form.localStart.slice(0, 10),
                  }),
              ),
            )
          }
          contextSearch={safeReturnPath("/screenings" + search).slice(
            "/screenings".length,
          )}
        />
      )}
    </>
  );
}
