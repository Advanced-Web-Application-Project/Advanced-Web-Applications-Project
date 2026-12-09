const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Helsinki",
  dateStyle: "medium",
  timeStyle: "short",
});
const zone = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Helsinki",
  timeZoneName: "short",
});
export function helsinkiDateTime(instant) {
  const date = new Date(instant);
  return `${dateTime.format(date)} ${zone.formatToParts(date).find((part) => part.type === "timeZoneName").value}`;
}
