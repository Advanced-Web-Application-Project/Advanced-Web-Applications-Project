import { Outlet, Link, Navigate, useLocation } from "react-router";
import { useContext } from "react";
import { useNavigationContinuity } from "../shared/hooks/useNavigationContinuity.js";
import AccountNavigation from "../features/account/components/AccountNavigation.jsx";
import CheckoutWorkspace from "../features/bookings/components/CheckoutWorkspace.jsx";
import { useBookingDraft } from "../features/bookings/BookingDraftContext.js";
import { CustomerSessionContext } from "../features/account/CustomerSessionContext.js";
import { MyReservationsLink } from "../features/bookings/components/MyReservations.jsx";
import MovieCredits from "../shared/components/MovieCredits.jsx";

export default function CustomerLayout() {
  const model = useContext(CustomerSessionContext),
    location = useLocation();
  const { draft, locked } = useBookingDraft();
  useNavigationContinuity();
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header shell">
        <Link className="wordmark" to="/" aria-label="RIO cinema home">
          RIO<span>cinema</span>
        </Link>
        <nav className="header-actions" aria-label="Account and cinema">
          <Link className="header-link" to="/">
            Films
          </Link>
          {model && (
            <>
              <MyReservationsLink />
              <AccountNavigation />
            </>
          )}
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="shell customer-main">
        {draft && location.pathname !== "/checkout" && (
          <p>
            <Link
              className="retry-button back-link"
              to={`/checkout?${draft.query}`}
            >
              Resume checkout
            </Link>
          </p>
        )}
        {locked &&
        location.pathname !== "/checkout" &&
        !["/bookings", "/reservations"].includes(location.pathname) &&
        !location.pathname.startsWith("/account/") ? (
          <Navigate to={`/checkout?${draft.query}`} replace />
        ) : (
          <Outlet />
        )}
        <CheckoutWorkspace />
      </main>
      <footer className="site-footer shell">
        <div>
          <span className="footer-brand">RIO</span>
          <p>Cinema in Finland. Stories for everyone.</p>
        </div>
        <MovieCredits />
      </footer>
    </>
  );
}
