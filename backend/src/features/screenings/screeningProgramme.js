// Calendar/history classification only. Reading a programme never changes a
// screening, booking, ticket or payment, and does not claim actual playback.
export function screeningPhase(screening, asOf) {
  if (["removed", "cancelled"].includes(screening.lifecycle_status))
    return screening.lifecycle_status;
  if (!screening.ends_at || !screening.occupied_until) return "runtime_missing";
  const now = Date.parse(asOf);
  if (now >= Date.parse(screening.occupied_until)) return "archived";
  if (now >= Date.parse(screening.ends_at)) return "turnaround";
  if (now >= Date.parse(screening.screening_time)) return "showing";
  return "scheduled";
}
