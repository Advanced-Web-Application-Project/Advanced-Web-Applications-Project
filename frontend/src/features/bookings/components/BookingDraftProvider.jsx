import { useCallback, useMemo, useRef, useState } from "react";
import { BookingDraftContext } from "../BookingDraftContext.js";
export default function BookingDraftProvider({ children }) {
  const [draft, setDraft] = useState(null),
    [locked, setLocked] = useState(false),
    sequence = useRef(0);
  const clear = useCallback(() => {
    setDraft(null);
    setLocked(false);
  }, []);
  const start = useCallback(
    (context, query) => {
      if (locked) return false;
      setDraft({ id: ++sequence.current, context, query });
      return true;
    },
    [locked],
  );
  const value = useMemo(
    () => ({ draft, locked, start, clear, setLocked }),
    [draft, locked, start, clear],
  );
  return (
    <BookingDraftContext.Provider value={value}>
      {children}
    </BookingDraftContext.Provider>
  );
}
