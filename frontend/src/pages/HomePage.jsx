import MovieCredits from "../shared/components/MovieCredits.jsx";
import PrivateTicket from "../features/tickets/components/PrivateTicket.jsx";
import CustomerPaymentReceipt from "../features/payments/components/CustomerPaymentReceipt.jsx";
import { useContext, useState, useCallback, useEffect } from "react";
import CheckoutOptions, {
  CustomerReservationsSlot,
} from "../features/bookings/components/CheckoutOptions.jsx";
import { MyReservationsLink } from "../features/bookings/components/MyReservations.jsx";
import PaymentReceipt from "../features/payments/components/PaymentReceipt.jsx";
import Icon from "../shared/components/Icon.jsx";
import SelectionSummary from "../features/seats/components/SelectionSummary.jsx";
import SeatSelection from "../features/seats/components/SeatSelection.jsx";
import ScreeningSelection from "../features/screenings/components/ScreeningSelection.jsx";
import CustomerAccount from "../features/account/components/CustomerAccount.jsx";
import { CustomerSessionContext } from "../features/account/CustomerSessionContext.js";

function CustomerAccountSlot() {
  const sessionModel = useContext(CustomerSessionContext);
  return sessionModel ? (
    <>
      <CustomerAccount />
      <MyReservationsLink />
    </>
  ) : null;
}

export default function HomePage({ accountLink }) {
  const [ticketLink, setTicketLink] = useState(() => {
    const token = /^#ticket=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/.exec(
      window.location.hash,
    )?.[1];
    const id = new URLSearchParams(window.location.search).get("ticket");
    return token
      ? { token }
      : window.location.hash.startsWith("#ticket")
        ? { invalid: true }
        : id
          ? { id }
          : null;
  });
  useEffect(() => {
    const clearProof = () => {
      if (window.location.hash.startsWith("#ticket"))
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search,
        );
    };
    const receiveLink = () => {
      if (!window.location.hash.startsWith("#ticket")) return;
      const token = /^#ticket=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})$/.exec(
        window.location.hash,
      )?.[1];
      setTicketLink(token ? { token } : { invalid: true });
      clearProof();
    };
    clearProof();
    window.addEventListener("hashchange", receiveLink);
    return () => window.removeEventListener("hashchange", receiveLink);
  }, []);
  const [paymentId, setPaymentId] = useState(() =>
    new URLSearchParams(window.location.search).get("payment"),
  );
  const [reservationPaymentId, setReservationPaymentId] = useState(() =>
    new URLSearchParams(window.location.search).get("reservationPayment"),
  );
  const [checkout, setCheckout] = useState(null);
  const [reservationRevision, setReservationRevision] = useState(0);
  const [browseChoices, setBrowseChoices] = useState(undefined);
  const paymentConfirmed = useCallback(
    () => setReservationRevision((n) => n + 1),
    [],
  );
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header shell">
        <a className="wordmark" href="#main" aria-label="RIO cinema home">
          RIO<span>cinema</span>
        </a>
        <nav className="header-actions" aria-label="Account and cinema">
          <CustomerAccountSlot />
          <a className="header-link" href="#cinemas">
            Find a screening <Icon name="arrow-up-right" />
          </a>
        </nav>
      </header>
      <main id="main" className="shell">
        {accountLink}
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow">Good films. Great company.</p>
            <h1 id="hero-title">
              Make room for
              <br />a great story.
            </h1>
            <p className="intro">
              Big-screen moments, a little closer to home.
              <br />
              Find your local RIO cinema.
            </p>
            <a className="primary-link" href="#cinemas">
              Find a screening <Icon name="arrow-down" />
            </a>
          </div>
          <div className="cinema-art" aria-hidden="true">
            <div className="art-frame">
              <Icon name="star-octogram" className="art-star" />
              <span className="art-caption">
                See you
                <br />
                at RIO.
              </span>
            </div>
            <span className="art-note">Lights down. Stories on.</span>
          </div>
        </section>
        {ticketLink ? (
          <PrivateTicket
            link={ticketLink}
            onBack={() => {
              const url = new URL(window.location.href);
              url.searchParams.delete("ticket");
              window.history.replaceState(null, "", url);
              setTicketLink(null);
            }}
          />
        ) : reservationPaymentId ? (
          <CustomerPaymentReceipt
            id={reservationPaymentId}
            onPaid={paymentConfirmed}
            onBack={() => {
              const url = new URL(window.location.href);
              url.searchParams.delete("reservationPayment");
              window.history.replaceState(null, "", url);
              setReservationPaymentId(null);
              setReservationRevision((n) => n + 1);
            }}
          />
        ) : paymentId ? (
          <PaymentReceipt
            id={paymentId}
            onBack={() => {
              const url = new URL(window.location.href);
              url.searchParams.delete("payment");
              window.history.replaceState(null, "", url);
              setPaymentId(null);
            }}
          />
        ) : checkout ? (
          <CheckoutOptions
            context={checkout}
            onReserved={() => setReservationRevision((n) => n + 1)}
            onBack={() => {
              setBrowseChoices({
                cityId: checkout.city.id,
                screenId: checkout.screen.id,
                filmId: checkout.film.id,
                screeningId: checkout.screening.id,
              });
              setCheckout(null);
            }}
          />
        ) : (
          <ScreeningSelection
            initialChoices={browseChoices}
            renderSeatSelection={(context) => (
              <SeatSelection
                screen={context.screen}
                screening={context.screening}
                renderSummary={(selection) => (
                  <SelectionSummary
                    {...context}
                    {...selection}
                    onCheckout={() =>
                      setCheckout({
                        city: context.city,
                        film: context.film,
                        screen: context.screen,
                        screening: context.screening,
                        showtime: context.showtime,
                        selected: selection.selected,
                      })
                    }
                  />
                )}
              />
            )}
          />
        )}
        <CustomerReservationsSlot revision={reservationRevision} />
        <MovieCredits />
      </main>
      <footer className="site-footer shell">
        <span className="footer-brand">RIO</span>
        <p>Cinema in Finland. Stories for everyone.</p>
      </footer>
    </>
  );
}
