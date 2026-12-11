import {
  Route,
  Routes,
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router";
import { useState } from "react";
import BookingDraftProvider from "../features/bookings/components/BookingDraftProvider.jsx";
import { useBookingDraft } from "../features/bookings/BookingDraftContext.js";
import { bookingQuery } from "../features/bookings/services/bookingNavigation.js";
import CheckoutPage from "../pages/CheckoutPage.jsx";
import AccountPage from "../pages/AccountPage.jsx";
import CustomerLayout from "../layouts/CustomerLayout.jsx";
import FilmsPage from "../pages/FilmsPage.jsx";
import FilmPage from "../pages/FilmPage.jsx";
import BookingPage from "../pages/BookingPage.jsx";
import { CustomerReservationsSlot } from "../features/bookings/components/CheckoutOptions.jsx";

function EntryPage() {
  const location = useLocation(),
    navigate = useNavigate();
  const [special] = useState(() => {
    const params = new URLSearchParams(location.search);
    if (
      ["ticket", "payment", "reservationPayment"].some((key) =>
        params.has(key),
      ) ||
      /^#ticket/.test(location.hash)
    )
      return "receipt";
    if (/^#(?:verify-email|reset-password)(?:=|$)/.test(location.hash))
      return location.hash.startsWith("#reset-password")
        ? "reset-password"
        : "verify-email";
    return null;
  });
  if (special === "receipt")
    return <BookingPage onExit={() => navigate("/", { replace: true })} />;
  if (special === "verify-email" || special === "reset-password")
    return <AccountPage legacyAction={special} />;
  return <FilmsPage />;
}
function BookingRoute() {
  const [params] = useSearchParams(),
    navigate = useNavigate();
  const { start } = useBookingDraft();
  const choices = {};
  for (const key of ["cityId", "screenId", "filmId", "screeningId"]) {
    const value = params.get(key);
    if (
      !/^\d+$/.test(value ?? "") ||
      Number(value) < 1 ||
      Number(value) > 2147483647
    )
      return (
        <>
          <h1 tabIndex={-1}>Choose a screening first</h1>
          <Link to="/">Browse films</Link>
        </>
      );
    choices[key] = Number(value);
  }
  const back = new URLSearchParams();
  for (const key of ["cityId", "date", "range", "q"])
    if (params.has(key)) back.set(key, params.get(key));
  return (
    <>
      <h1 className="booking-page-title" tabIndex={-1}>
        Your visit
      </h1>
      <BookingPage
        key={params.toString()}
        compact
        onCheckout={(context) => {
          const query = bookingQuery(context, params.toString());
          if (start(context, query)) navigate(`/checkout?${query}`);
        }}
        initialChoices={choices}
        onChangeScreening={() => navigate(`/films/${choices.filmId}?${back}`)}
      />
    </>
  );
}
export default function CustomerRoutes() {
  return (
    <BookingDraftProvider>
      <DraftRoutes />
    </BookingDraftProvider>
  );
}
function DraftRoutes() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const entryKey =
    ["ticket", "payment", "reservationPayment"].some((key) =>
      params.has(key),
    ) || /^#(?:ticket|verify-email|reset-password)/.test(location.hash)
      ? location.key
      : "browse";
  return (
    <Routes>
      <Route element={<CustomerLayout />}>
        <Route index element={<EntryPage key={entryKey} />} />
        <Route path="films/:filmId" element={<FilmPage />} />
        <Route path="booking" element={<BookingRoute />} />
        <Route path="checkout" element={<CheckoutPage />} />
        <Route
          path="account/:action"
          element={<AccountPage key={location.key} />}
        />
        <Route
          path="bookings"
          element={
            <>
              <h1 tabIndex={-1}>Your bookings</h1>
              <CustomerReservationsSlot />
            </>
          }
        />
        <Route
          path="reservations"
          element={
            <>
              <h1 tabIndex={-1}>Your bookings</h1>
              <CustomerReservationsSlot />
            </>
          }
        />
        <Route
          path="*"
          element={
            <>
              <h1 tabIndex={-1}>Page not found</h1>
              <Link to="/">Browse films</Link>
            </>
          }
        />
      </Route>
    </Routes>
  );
}
