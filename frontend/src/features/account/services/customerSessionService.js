import { ApiError } from "../../../shared/services/apiClient.js";

export function validateCustomerSession(data) {
  const user = data?.user;
  if (
    !user ||
    !Number.isInteger(user.id) ||
    user.id < 1 ||
    typeof user.email !== "string" ||
    typeof data.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(data.expiresAt)) ||
    Date.parse(data.expiresAt) <= Date.now() ||
    typeof data.csrfToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(data.csrfToken)
  )
    throw new ApiError(
      "The customer service returned an unexpected identity.",
      0,
      "INVALID_IDENTITY",
    );
  return {
    user: { id: user.id, email: user.email },
    expiresAt: data.expiresAt,
    csrfToken: data.csrfToken,
  };
}

export function createCustomerSessionService(request) {
  const post = (path, body, signal) =>
    request(`/customer/${path}`, {
      method: "POST",
      body,
      signal,
      cache: "no-store",
      credentials: "include",
      timeoutMs: 20000,
      headers: { "X-RIO-Customer": "1" },
    });
  return {
    current: async (signal) =>
      validateCustomerSession(
        await request("/customer/session", {
          signal,
          cache: "no-store",
          timeoutMs: 20000,
          credentials: "include",
        }),
      ),
    login: async (email, password, signal) =>
      validateCustomerSession(
        await request("/customer/login", {
          method: "POST",
          body: { email, password },
          signal,
          cache: "no-store",
          timeoutMs: 20000,
          credentials: "include",
          headers: { "X-RIO-Customer": "1" },
        }),
      ),
    register: async (email, password, signal) => {
      const result = await post("register", { email, password }, signal);
      if (result?.verificationRequired !== true)
        throw new ApiError("Registration could not be confirmed.", 0);
      return result;
    },
    requestVerification: (email, signal) =>
      post("verification/request", { email }, signal),
    requestReset: (email, signal) =>
      post("password-reset/request", { email }, signal),
    verifyEmail: (token, signal) =>
      post("verification/complete", { token }, signal),
    resetPassword: (token, password, signal) =>
      post("password-reset/complete", { token, password }, signal),
    logout: (token, signal) =>
      request("/customer/logout", {
        method: "POST",
        signal,
        cache: "no-store",
        timeoutMs: 20000,
        credentials: "include",
        headers: { "X-CSRF-Token": token },
      }),
  };
}
