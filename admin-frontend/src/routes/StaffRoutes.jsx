import StaffReservationPage from "../pages/StaffReservationPage.jsx";
import FilmEditorPage from "../pages/FilmEditorPage.jsx";
import ScreeningEditorPage from "../pages/ScreeningEditorPage.jsx";
import ScreeningDetailPage from "../pages/ScreeningDetailPage.jsx";
import { Activity } from "react";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useSearchParams,
} from "react-router";
import { useSession } from "../features/session/hooks/useSession.js";
import SignInForm from "../features/session/components/SignInForm.jsx";
import StatusPanel from "../shared/components/StatusPanel.jsx";
import StaffLayout from "../layouts/StaffLayout.jsx";
import ScreeningsPage from "../pages/ScreeningsPage.jsx";
import NotFoundPage from "../pages/NotFoundPage.jsx";
import PricesPage from "../pages/PricesPage.jsx";
import FilmsPage from "../pages/FilmsPage.jsx";
import { safeReturnPath } from "./returnPath.js";

export default function StaffRoutes() {
  const { status, model, session } = useSession(),
    location = useLocation(),
    [params] = useSearchParams();
  const retainFilmEditor =
    /^\/films(?:\/new|\/\d+\/edit)?$/.test(location.pathname) &&
    session?.user.role === "administrator";
  if ((status === "checking" && !retainFilmEditor) || status === "signingOut")
    return (
      <StatusPanel
        title={
          status === "signingOut" ? "Signing out…" : "Checking your session…"
        }
        busy
      >
        <p>Please wait.</p>
      </StatusPanel>
    );
  if (["error", "forbidden", "unavailable"].includes(status))
    return (
      <StatusPanel
        title={
          status === "forbidden"
            ? "Staff access denied"
            : status === "unavailable"
              ? "Staff sign-in isn’t available"
              : "Couldn’t check your session"
        }
        action={() => model.check()}
      >
        {status === "forbidden" ? (
          <p>Use the approved staff website, or contact your administrator.</p>
        ) : status === "unavailable" ? (
          <p>
            Staff access hasn’t been enabled yet. Contact the person who manages
            RIO.
          </p>
        ) : (
          <p>We couldn’t verify your session. Please try again.</p>
        )}
      </StatusPanel>
    );
  if (status === "signOutError")
    return (
      <StatusPanel
        title="Sign-out not confirmed"
        action={() => model.signOut()}
        label="Retry sign-out"
      >
        <p>
          Your workspace has been cleared. We couldn’t confirm that the server
          signed you out.
        </p>
        <button className="secondary" onClick={() => model.check()}>
          Check session
        </button>
      </StatusPanel>
    );
  if (
    status !== "authenticated" &&
    !(status === "checking" && retainFilmEditor)
  )
    return location.pathname === "/sign-in" ? (
      <SignInForm />
    ) : (
      <Navigate
        to={
          "/sign-in?returnTo=" +
          encodeURIComponent(
            safeReturnPath(location.pathname + location.search),
          )
        }
        replace
      />
    );
  if (location.pathname === "/sign-in")
    return <Navigate to={safeReturnPath(params.get("returnTo"))} replace />;
  return (
    <>
      {status === "checking" && (
        <StatusPanel title="Checking your session…" busy>
          <p>Please wait.</p>
        </StatusPanel>
      )}
      {/* Keep the native file input alive while its chooser changes focus.
          Activity hides the editor and cleans up effects during revalidation.
          A changed account, scope or session discards the entire saved tree. */}
      <Activity
        key={JSON.stringify([session.user, session.csrfToken])}
        mode={status === "checking" ? "hidden" : "visible"}
      >
        <Routes>
          <Route element={<StaffLayout />}>
            <Route index element={<Navigate to="/screenings" replace />} />
            <Route path="screenings" element={<ScreeningsPage />} />
            <Route path="screenings/new" element={<ScreeningEditorPage />} />
            <Route
              path="screenings/:screeningId/edit"
              element={<ScreeningEditorPage />}
            />
            <Route
              path="screenings/:screeningId"
              element={<ScreeningDetailPage />}
            />
            <Route
              path="screenings/:screeningId/bookings"
              element={<ScreeningDetailPage view="bookings" />}
            />
            <Route
              path="screenings/:screeningId/reserve/*"
              element={<StaffReservationPage />}
            />
            <Route path="prices" element={<PricesPage />} />
            <Route path="films" element={<FilmsPage />} />
            <Route path="films/new" element={<FilmEditorPage />} />
            <Route path="films/:filmId/edit" element={<FilmEditorPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Activity>
    </>
  );
}
