export function formatScreeningTime(value) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(new Date(value));
}
export function validateScreeningList(data) {
  if (
    !data ||
    !Array.isArray(data.screenings) ||
    !Array.isArray(data.cities) ||
    !Array.isArray(data.screens) ||
    !data.filters ||
    !Number.isFinite(Date.parse(data.as_of))
  )
    throw Error("Invalid screening list response");
  return data;
}
