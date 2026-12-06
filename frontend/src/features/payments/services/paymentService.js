import { apiRequest, ApiError } from "../../../shared/services/apiClient.js";
export const paymentIdValid = (id) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    id,
  );
const request = (path, options = {}) =>
  apiRequest(path, {
    credentials: "include",
    cache: "no-store",
    timeoutMs: 15000,
    ...options,
  });
export const paymentConfiguration = (signal) =>
  request("/payments/config", { signal });
export async function beginPayment(hold) {
  return checkDestination(
    await request("/payments/guest", {
      method: "POST",
      body: { bookingId: hold.bookingId },
      headers: { Authorization: `Bearer ${hold.holdToken}` },
    }),
  );
}
export async function resumePayment(id) {
  return checkDestination(
    await request(`/payments/guest/${id}/resume`, { method: "POST" }),
  );
}
function checkDestination(data) {
  const url = new URL(data?.url, window.location.origin);
  if (
    !paymentIdValid(data?.id) ||
    (!(url.protocol === "https:" && url.hostname === "checkout.stripe.com") &&
      !(
        url.origin === window.location.origin &&
        (url.searchParams.get("payment") === data.id ||
          url.searchParams.get("reservationPayment") === data.id)
      ))
  )
    throw new ApiError(
      "The payment destination could not be verified. Please retry.",
    );
  return url.href;
}
export async function readPayment(id, signal) {
  if (!paymentIdValid(id)) throw new ApiError("Payment not found.");
  const data = await request(`/payments/guest/${id}`, { signal });
  return validatePayment(data, id);
}
function validatePayment(data, id) {
  if (
    data?.id !== id ||
    ![
      "creating",
      "pending",
      "paid",
      "expired",
      "refund_pending",
      "refunded",
      "refund_failed",
    ].includes(data.state) ||
    !Number.isInteger(data.bookingId) ||
    !Number.isSafeInteger(data.amountCents) ||
    data.amountCents < 1 ||
    data.currency !== "EUR" ||
    !Array.isArray(data.tickets)
  )
    throw new ApiError(
      "The payment response could not be verified. Please retry.",
    );
  return data;
}

export const currentPaymentSession = (model, session) => {
  const current = model.getSnapshot();
  return (
    current.status === "authenticated" &&
    current.session?.user.id === session.user.id &&
    current.session.expiresAt === session.expiresAt &&
    current.session.csrfToken === session.csrfToken
  );
};
const customerRequest = (path, session, options = {}) =>
  request(`/customer/payments${path}`, {
    ...options,
    headers: { "X-CSRF-Token": session.csrfToken, ...options.headers },
  });
export async function beginReservationPayment(bookingId, session) {
  return checkDestination(
    await customerRequest("", session, { method: "POST", body: { bookingId } }),
  );
}
export async function resumeReservationPayment(id, session) {
  if (!paymentIdValid(id)) throw new ApiError("Payment not found.");
  return checkDestination(
    await customerRequest(`/${id}/resume`, session, { method: "POST" }),
  );
}
export async function readReservationPayment(id, session, signal) {
  if (!paymentIdValid(id)) throw new ApiError("Payment not found.");
  const data = validatePayment(
    await customerRequest(`/${id}`, session, { signal }),
    id,
  );
  if (
    data.kind !== "customer" ||
    typeof data.canPay !== "boolean" ||
    typeof data.reservationActive !== "boolean"
  )
    throw new ApiError(
      "The reservation payment response could not be verified.",
    );
  return data;
}
