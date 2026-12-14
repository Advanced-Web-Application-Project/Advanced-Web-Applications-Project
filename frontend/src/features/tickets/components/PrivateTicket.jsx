import { useState, useEffect, useRef } from "react";
import { openTicket, readTicket } from "../services/ticketService.js";
import TicketDetails from "./TicketDetails.jsx";
export default function PrivateTicket({ link, onBack }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (link.invalid)
          throw Error(
            "This private receipt link is invalid. Open the complete link in your confirmation email.",
          );
        let id = link.id;
        if (link.token) {
          const opened = await openTicket(link.token, controller.signal);
          id = opened.id;
          const url = new URL(window.location.href);
          url.searchParams.set("ticket", id);
          window.history.replaceState(null, "", url);
        }
        const receipt = await readTicket(id, controller.signal);
        if (
          receipt?.state !== "paid" ||
          !Number.isInteger(receipt.bookingId) ||
          !Array.isArray(receipt.tickets) ||
          !Number.isSafeInteger(receipt.amountCents)
        )
          throw Error("The receipt could not be verified. Please retry.");
        if (!controller.signal.aborted) {
          setData(receipt);
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      }
    }
    load();
    return () => controller.abort();
  }, [link, revision]);
  return (
    <section
      id="cinemas"
      className="selection-summary payment-receipt"
      aria-labelledby="private-ticket-title"
    >
      <p className="eyebrow">Your visit</p>
      <h2 id="private-ticket-title" ref={heading} tabIndex={-1}>
        {data ? "Payment confirmed" : "Your private receipt"}
      </h2>
      {data && (
        <>
          <TicketDetails data={data} />
          <p>
            Your places are confirmed. Keep the email link private; you can
            reopen it until 24 hours after the screening.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="seat-selection-actions">
        {data && (
          <button
            type="button"
            className="retry-button"
            onClick={() => window.print()}
          >
            Print / Save PDF
          </button>
        )}
        {error && (
          <button
            type="button"
            className="retry-button"
            onClick={() => setRevision((n) => n + 1)}
          >
            Try again
          </button>
        )}
        <button type="button" className="retry-button" onClick={onBack}>
          Return to screenings
        </button>
      </div>
    </section>
  );
}
