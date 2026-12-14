import FilmImportsPage from "../pages/FilmImportsPage.jsx";
import DashboardPage from "../pages/DashboardPage.jsx";
import ShowcasePage from "../pages/ShowcasePage.jsx";
import StaffReservationPage from "../pages/StaffReservationPage.jsx";
import FilmEditorPage from "../pages/FilmEditorPage.jsx";
import ScreeningEditorPage from "../pages/ScreeningEditorPage.jsx";
import ScreeningDetailPage from "../pages/ScreeningDetailPage.jsx";
import { Activity, useEffect, useLayoutEffect, useRef } from "react";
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
import StaffAccountsPage from "../pages/StaffAccountsPage.jsx";
import { safeReturnPath } from "./returnPath.js";

export default function StaffRoutes() {
  const { status, model, session } = useSession(),
    location = useLocation(),
    [params] = useSearchParams();
  const workspace = useRef(null),
    previousFocus = useRef(null),
    viewport = useRef(null);
  const route = location.pathname + location.search;
  useEffect(() => {
    let checking = false;
    return model.subscribe(() => {
      const state = model.getSnapshot(),
        node = workspace.current;
      const entering = state.status === "checking" && !checking;
      checking = state.status === "checking";
      if (!entering || !state.session || !node || viewport.current) return;
      const scrolling = document.scrollingElement ?? document.documentElement;
      viewport.current = {
        left: scrolling.scrollLeft,
        top: scrolling.scrollTop,
        route,
        owner: JSON.stringify([state.session.user, state.session.csrfToken]),
      };
      // Capture before Activity hides its children, so document height stays stable.
      node.style.minHeight = `${node.getBoundingClientRect().height}px`;
      previousFocus.current = node.contains(document.activeElement)
        ? document.activeElement
        : null;
    });
  }, [model, route]);
  useLayoutEffect(() => {
    if (status !== "authenticated") {
      if (status !== "checking") {
        viewport.current = null;
        previousFocus.current = null;
      }
      return;
    }
    if (!workspace.current || document.visibilityState === "hidden") return;
    workspace.current.style.minHeight = "";
    const target = previousFocus.current,
      saved = viewport.current;
    previousFocus.current = null;
    viewport.current = null;
    if (target?.isConnected && workspace.current.contains(target))
      target.focus({ preventScroll: true });
    if (
      !saved ||
      saved.route !== route ||
      saved.owner !== JSON.stringify([session.user, session.csrfToken])
    )
      return;
    const restore = () => {
      const current = model.getSnapshot();
      if (
        current.status !== "authenticated" ||
        JSON.stringify([current.session.user, current.session.csrfToken]) !==
          saved.owner
      )
        return;
      const scrolling = document.scrollingElement ?? document.documentElement;
      scrolling.scrollLeft = saved.left;
      scrolling.scrollTop = saved.top;
    };
    restore();
    // Native tab/focus restoration can run after React's layout effects.
    const frame = window.requestAnimationFrame(restore);
    return () => window.cancelAnimationFrame(frame);
  }, [status, session, model, route]);
  if ((status === "checking" && !session) || status === "signingOut")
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
  if (status !== "authenticated" && !(status === "checking" && session))
    return location.pathname === "/sign-in" ? (
      <SignInForm />
    ) : (
      <Navigate
        to={
          "/sign-in?returnTo=" +
          encodeURIComponent(
            safeReturnPath(
              location.pathname === "/"
                ? "/dashboard"
                : location.pathname + location.search,
            ),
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
        <div className="session-check-notice" role="status">
          Checking your session…
        </div>
      )}
      {/* Hide protected DOM/effects on suspension without collapsing page height.
          A changed identity/session still discards the entire saved tree. */}
      <div ref={workspace}>
        <Activity
          key={JSON.stringify([session.user, session.csrfToken])}
          mode={status === "checking" ? "hidden" : "visible"}
        >
          <Routes>
            <Route element={<StaffLayout />}>
              <Route index element={<Navigate to="/dashboard" replace />} />
              <Route path="dashboard" element={<DashboardPage />} />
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
              <Route path="films/imports" element={<FilmImportsPage />} />
              <Route
                path="films/imports/:kind/:runId"
                element={<FilmImportsPage />}
              />
              <Route path="showcase" element={<ShowcasePage />} />
              <Route path="films/new" element={<FilmEditorPage />} />
              <Route path="films/:filmId/edit" element={<FilmEditorPage />} />
              <Route path="staff-accounts" element={<StaffAccountsPage />} />
              <Route
                path="staff-accounts/new"
                element={<StaffAccountsPage create />}
              />
              <Route
                path="staff-accounts/:accountId"
                element={<StaffAccountsPage />}
              />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </Activity>
      </div>
    </>
  );
}
