import { useEffect, useState } from "react";
import { CustomerSessionContext } from "../CustomerSessionContext.js";
import { createCustomerSessionModel } from "../services/customerSessionModel.js";

export default function CustomerSessionProvider({ children, model: provided }) {
  const [model] = useState(() => provided ?? createCustomerSessionModel());
  useEffect(() => {
    model.check();
    const refresh = () => {
      if (
        document.visibilityState === "visible" &&
        model.getSnapshot().status === "authenticated"
      )
        model.check({ background: true });
    };
    const visibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(refresh, 60000);
    let expiry;
    const watchExpiry = () => {
      window.clearTimeout(expiry);
      const state = model.getSnapshot();
      if (state.status === "authenticated")
        expiry = window.setTimeout(
          () => model.check(),
          Math.min(
            2147483647,
            Math.max(0, Date.parse(state.session.expiresAt) - Date.now()),
          ),
        );
    };
    const unsubscribe = model.subscribe(watchExpiry);
    watchExpiry();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      model.stop();
      window.clearInterval(timer);
      window.clearTimeout(expiry);
      unsubscribe();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [model]);
  return (
    <CustomerSessionContext.Provider value={model}>
      {children}
    </CustomerSessionContext.Provider>
  );
}
