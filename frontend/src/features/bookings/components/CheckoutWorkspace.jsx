import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router";
import { useBookingDraft } from "../BookingDraftContext.js";
import CheckoutOptions from "./CheckoutOptions.jsx";
export default function CheckoutWorkspace() {
  const { draft, clear, setLocked } = useBookingDraft(),
    location = useLocation(),
    navigate = useNavigate();
  const active = location.pathname === "/checkout";
  // New read context on return/sign-in invalidates old quotes without remounting private attempts.
  const readKey = active ? location.key : "away";
  const context = useMemo(
    () => (draft ? { ...draft.context, readKey } : null),
    [draft, readKey],
  );
  if (!draft) return null;
  return (
    <div hidden={!active} className="checkout-workspace">
      <CheckoutOptions
        key={draft.id}
        context={context}
        active={active}
        onLockChange={setLocked}
        onBack={() => {
          const target = `/booking?${draft.query}`;
          clear();
          navigate(target, { replace: true });
        }}
      />
    </div>
  );
}
