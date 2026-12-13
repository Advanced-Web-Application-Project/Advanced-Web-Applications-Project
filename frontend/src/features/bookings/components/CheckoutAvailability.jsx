import { useEffect, useState } from "react";
import { apiRequest } from "../../../shared/services/apiClient.js";

export default function CheckoutAvailability({
  hold,
  session = null,
  children,
}) {
  const [result, setResult] = useState(null),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function read() {
      try {
        const data = await apiRequest(
          session
            ? `/customer/purchases/${hold.bookingId}`
            : `/bookings/${hold.bookingId}`,
          {
            signal: controller.signal,
            credentials: "include",
            cache: "no-store",
            timeoutMs: 15000,
            headers: session
              ? {}
              : { Authorization: `Bearer ${hold.holdToken}` },
          },
        );
        if (
          data?.bookingId !== hold.bookingId ||
          !["active", "cancelled", "removed"].includes(
            data.screeningStatus ?? "active",
          ) ||
          !["hold", "expired", "paid"].includes(data.status)
        )
          throw Error();
        if (!controller.signal.aborted) setResult({ data });
      } catch {
        if (!controller.signal.aborted) setResult({ error: true });
      }
      if (!controller.signal.aborted) timer = setTimeout(read, 5000);
    }
    // The creation response is fresh; subsequent checks also detect staff cancellation.
    if (attempt) void read();
    else timer = setTimeout(read, 5000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [hold, attempt, session]);
  if (result?.data?.screeningStatus === "cancelled")
    return (
      <p role="status" className="error-message">
        Screening cancelled — your places were released. No payment has been
        taken.
      </p>
    );
  if (
    result?.data?.status === "expired" ||
    result?.data?.screeningStatus === "removed"
  )
    return (
      <p role="status">
        This checkout is no longer available. Return to screenings and choose
        another visit.
      </p>
    );
  return (
    <>
      {result?.error && (
        <div role="alert">
          <p>Couldn’t confirm this screening is still available.</p>
          <button
            type="button"
            className="retry-button"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Check availability again
          </button>
        </div>
      )}
      <div hidden={Boolean(result?.error)}>{children}</div>
    </>
  );
}
