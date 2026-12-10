import { useState } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import CustomerAccount from "../features/account/components/CustomerAccount.jsx";
import CustomerLinkFlow from "../features/account/components/CustomerLinkFlow.jsx";
import { useCustomerSession } from "../features/account/hooks/useCustomerSession.js";
import {
  accountPath,
  safeReturnTo,
} from "../features/bookings/services/bookingNavigation.js";
const modes = {
  "sign-in": "login",
  register: "register",
  "forgot-password": "reset",
  "verify-email": "verify",
};
const titles = {
  "sign-in": "Sign in",
  register: "Create your RIO account",
  "forgot-password": "Forgot your password?",
  "verify-email": "Email activation",
  "reset-password": "Reset password",
};
const actions = {
  login: "sign-in",
  register: "register",
  reset: "forgot-password",
  verify: "verify-email",
};
export default function AccountPage({ legacyAction }) {
  const params = useParams(),
    location = useLocation(),
    navigate = useNavigate(),
    { status } = useCustomerSession();
  const action = legacyAction ?? params.action,
    returnTo = safeReturnTo(
      new URLSearchParams(location.search).get("returnTo"),
    );
  const [hasProof, setHasProof] = useState(() =>
    /^#(?:verify-email|reset-password)(?:=|$)/.test(window.location.hash),
  );
  if (!titles[action])
    return (
      <>
        <h1>Account page not found</h1>
        <Link to="/">Browse films</Link>
      </>
    );
  if (action === "sign-in" && status === "authenticated")
    return <Navigate to={returnTo} replace />;
  return (
    <section className="account-page">
      <h1 tabIndex={-1}>{titles[action]}</h1>
      {["verify-email", "reset-password"].includes(action) && (
        <>
          <CustomerLinkFlow
            key={action}
            expectedPurpose={action}
            onLinkChange={setHasProof}
            onClose={() => navigate(returnTo, { replace: true })}
            emptyMessage={
              action === "reset-password"
                ? "Open the complete link from your email to continue."
                : undefined
            }
          />
          {(hasProof || action === "reset-password") && (
            <Link
              className="back-link"
              to={accountPath(
                action === "reset-password"
                  ? "forgot-password"
                  : "verify-email",
                returnTo,
              )}
            >
              Request a new email
            </Link>
          )}
        </>
      )}
      {!hasProof && modes[action] && (
        <CustomerAccount
          key={action}
          pageMode={modes[action]}
          onModeChange={(mode) =>
            navigate(accountPath(actions[mode], returnTo))
          }
          onSignedIn={() => navigate(returnTo, { replace: true })}
        />
      )}
      <p>
        <Link className="back-link" to={returnTo}>
          {returnTo.startsWith("/checkout")
            ? "Return to checkout"
            : returnTo.startsWith("/booking")
              ? "Return to seats"
              : "Back to films"}
        </Link>
      </p>
    </section>
  );
}
