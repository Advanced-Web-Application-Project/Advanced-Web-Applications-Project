import { apiRequest, ApiError } from "../../../shared/services/apiClient.js";
const request = (path, options = {}) =>
  apiRequest(path, {
    credentials: "include",
    cache: "no-store",
    timeoutMs: 15000,
    ...options,
  });
export const openTicket = (token, signal) =>
  request("/tickets/open", { method: "POST", body: { token }, signal });
export const readTicket = (id, signal) => {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      id ?? "",
    )
  )
    throw new ApiError("This private receipt link is invalid.");
  return request(`/tickets/${id}`, { signal });
};
export async function emailConfirmation(id, session) {
  const data = await request(
    session
      ? `/customer/payments/${id}/confirmation`
      : `/payments/guest/${id}/confirmation`,
    {
      method: "POST",
      headers: session ? { "X-CSRF-Token": session.csrfToken } : {},
    },
  );
  if (
    !["queued", "sending", "sent", "failed", "expired"].includes(data?.delivery)
  )
    throw new ApiError("Email delivery could not be checked. Please retry.");
  return data;
}
