import { Link, useInRouterContext, useLocation } from "react-router";
import { accountPath } from "../services/bookingNavigation.js";
import { useCallback, useContext, useState, useSyncExternalStore } from "react";
import { CustomerSessionContext } from "../../account/CustomerSessionContext.js";
import GuestCheckout from "./GuestCheckout.jsx";
import CustomerReservation from "./CustomerReservation.jsx";
import MyReservations from "./MyReservations.jsx";
export function CustomerReservationsSlot({ revision }) {
  const model = useContext(CustomerSessionContext);
  return model ? <MyReservations key={revision} /> : null;
}
export default function CheckoutOptions(props) {
  const model = useContext(CustomerSessionContext);
  return model ? (
    <AccountCheckout {...props} model={model} />
  ) : (
    <GuestCheckout {...props} />
  );
}
function AccountCheckout({ model, ...props }) {
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const [mode, setMode] = useState("guest");
  const [guestLocked, setGuestLocked] = useState(false);
  const [categories, setCategories] = useState(null);
  const notifyLock = props.onLockChange;
  const onGuestLock = useCallback(
    (locked) => {
      setGuestLocked(locked);
      notifyLock?.(locked);
    },
    [notifyLock],
  );
  if (mode !== "guest")
    return (
      <CustomerReservation
        ownerId={mode}
        initialItems={categories}
        {...props}
      />
    );
  return (
    <>
      <div className="seat-selection-actions">
        <button
          type="button"
          className="retry-button"
          disabled={state.status !== "authenticated" || guestLocked}
          onClick={() => setMode(state.session.user.id)}
        >
          Reserve now, pay later
        </button>
        {state.status !== "authenticated" && (
          <p>
            Sign in to make an unpaid reservation. Guest checkout remains
            available. <CheckoutSignIn />
          </p>
        )}
      </div>
      <GuestCheckout
        {...props}
        account={state}
        model={model}
        onLockChange={onGuestLock}
        onCategoriesChange={setCategories}
      />
    </>
  );
}

function CheckoutSignIn() {
  const routed = useInRouterContext();
  return routed ? <CheckoutSignInLink /> : null;
}
function CheckoutSignInLink() {
  const location = useLocation();
  return (
    <Link to={accountPath("sign-in", location.pathname + location.search)}>
      Sign in to reserve
    </Link>
  );
}
