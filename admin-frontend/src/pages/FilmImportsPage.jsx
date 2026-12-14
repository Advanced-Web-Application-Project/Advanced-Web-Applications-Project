import { Link, useLocation, useParams } from "react-router";
import { useSession } from "../features/session/hooks/useSession.js";
import ImportReview from "../features/filmImports/components/ImportReview.jsx";
import { readReviewLocation } from "../features/filmImports/services/importReview.js";
export default function FilmImportsPage() {
  const { session } = useSession(),
    location = useLocation(),
    { kind, runId } = useParams();
  if (session?.user?.role !== "administrator")
    return (
      <>
        <h1>Access denied</h1>
        <p>Only administrators can review film imports.</p>
        <Link className="button-link" to="/screenings">
          Back to Screenings
        </Link>
      </>
    );
  const context = readReviewLocation(location.pathname, location.search);
  if (!context)
    return (
      <>
        <h1>Import page not found</h1>
        <Link className="button-link" to="/films/imports">
          Back to import history
        </Link>
      </>
    );
  return (
    <>
      <p className="eyebrow">Administration</p>
      <h1 id="page-title">Film imports</h1>
      <p className="intro">Review release scans and catalogue updates.</p>
      <ImportReview
        context={context}
        kind={kind ?? context.kind}
        runId={runId}
      />
    </>
  );
}
