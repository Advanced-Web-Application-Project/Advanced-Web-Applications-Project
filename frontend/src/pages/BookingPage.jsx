import PrivateTicket from "../features/tickets/components/PrivateTicket.jsx";
import CustomerPaymentReceipt from "../features/payments/components/CustomerPaymentReceipt.jsx";
import { useState, useCallback, useEffect } from "react";
import CheckoutOptions, {
  CustomerReservationsSlot,
} from "../features/bookings/components/CheckoutOptions.jsx";
import PaymentReceipt from "../features/payments/components/PaymentReceipt.jsx";
import SelectionSummary from "../features/seats/components/SelectionSummary.jsx";
import SeatSelection from "../features/seats/components/SeatSelection.jsx";
import ScreeningSelection from "../features/screenings/components/ScreeningSelection.jsx";

export default function BookingPage({
  initialChoices,
  compact = false,
  onChangeScreening,
  onExit,
  onCheckout,
}) {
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
  const [browseChoices, setBrowseChoices] = useState(initialChoices);
  const paymentConfirmed = useCallback(
    () => setReservationRevision((n) => n + 1),
    [],
  );
  return (
    <>
      {ticketLink ? (
        <PrivateTicket
          link={ticketLink}
          onBack={() => {
            const url = new URL(window.location.href);
            url.searchParams.delete("ticket");
            window.history.replaceState(null, "", url);
            setTicketLink(null);
            onExit?.();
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
            onExit?.();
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
            onExit?.();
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
          compact={compact}
          onChangeScreening={onChangeScreening}
          renderSeatSelection={(context) => (
            <SeatSelection
              screen={context.screen}
              screening={context.screening}
              renderSummary={(selection) => (
                <SelectionSummary
                  {...context}
                  {...selection}
                  onCheckout={() =>
                    (onCheckout ?? setCheckout)({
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
      {!compact && <CustomerReservationsSlot revision={reservationRevision} />}
    </>
  );
}
