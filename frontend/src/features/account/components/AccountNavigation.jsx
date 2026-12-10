import { useState } from "react";
import { Link, useLocation } from "react-router";
import { useCustomerSession } from "../hooks/useCustomerSession.js";
import { accountPath } from "../../bookings/services/bookingNavigation.js";
export default function AccountNavigation() {
  const { status, session, model } = useCustomerSession(),
    location = useLocation();
  const [error, setError] = useState("");
  const returnTo = location.pathname.startsWith("/account/")
    ? new URLSearchParams(location.search).get("returnTo")
    : location.pathname + location.search;
  async function signOut() {
    setError("");
    try {
      await model.signOut();
    } catch {
      setError(
        "We couldn’t confirm sign-out. Check your session before retrying.",
      );
    }
  }
  return (
    <div className="customer-account">
      {status === "authenticated" || status === "signingOut" ? (
        <>
          <button
            className="account-button"
            disabled={status === "signingOut"}
            onClick={signOut}
          >
            {status === "signingOut" ? "Signing out…" : "Sign out"}
          </button>
          {status === "authenticated" && (
            <span className="account-status">
              Signed in as {session.user.email}
            </span>
          )}
        </>
      ) : (
        <Link className="account-button" to={accountPath("sign-in", returnTo)}>
          Sign in
        </Link>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
