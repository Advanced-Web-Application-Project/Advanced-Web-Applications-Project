import { useContext, useState, useSyncExternalStore } from "react";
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
  if (mode !== "guest")
    return <CustomerReservation ownerId={mode} {...props} />;
  return (
    <>
      <div className="seat-selection-actions">
        <button
          type="button"
          className="retry-button"
          disabled={state.status !== "authenticated"}
          onClick={() => setMode(state.session.user.id)}
        >
          Reserve now, pay later
        </button>
        {state.status !== "authenticated" && (
          <p>
            Sign in to make an unpaid reservation. Guest checkout remains
            available.
          </p>
        )}
      </div>
      <GuestCheckout {...props} />
    </>
  );
}
