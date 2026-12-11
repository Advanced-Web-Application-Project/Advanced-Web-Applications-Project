const idKeys = ["cityId", "screenId", "filmId", "screeningId"];
export function bookingQuery(context, search = "") {
  const source = new URLSearchParams(search),
    params = new URLSearchParams();
  for (const [key, value] of Object.entries({
    cityId: context.city.id,
    screenId: context.screen.id,
    filmId: context.film.id,
    screeningId: context.screening.id,
  }))
    params.set(key, String(value));
  for (const key of ["date", "range", "q"])
    if (source.has(key)) params.set(key, source.get(key).slice(0, 200));
  return params.toString();
}
export function seatReturn(search = "") {
  const source = new URLSearchParams(search),
    params = new URLSearchParams();
  for (const key of idKeys) {
    const value = source.get(key);
    if (
      !/^\d+$/.test(value ?? "") ||
      Number(value) < 1 ||
      Number(value) > 2147483647 ||
      source.getAll(key).length !== 1
    )
      return "/";
    params.set(key, String(Number(value)));
  }
  for (const key of ["date", "range", "q"])
    if (source.has(key)) params.set(key, source.get(key).slice(0, 200));
  return `/booking?${params}`;
}
// Only public navigation context is allowed. Proofs and private state never enter history.
export function safeReturnTo(value) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    [...value].some((char) => char.charCodeAt(0) <= 32)
  )
    return "/";
  try {
    const url = new URL(value, "https://rio.invalid");
    if (
      url.origin !== "https://rio.invalid" ||
      url.hash ||
      !/^(?:\/|\/checkout|\/booking|\/reservations|\/bookings|\/films\/[1-9]\d*)$/.test(
        url.pathname,
      )
    )
      return "/";
    const params = new URLSearchParams();
    for (const key of [...idKeys, "date", "range", "q"])
      if (url.searchParams.getAll(key).length === 1)
        params.set(key, url.searchParams.get(key).slice(0, 200));
    return url.pathname + (params.size ? `?${params}` : "");
  } catch {
    return "/";
  }
}
export function accountPath(action, returnTo) {
  const target = safeReturnTo(returnTo);
  return `/account/${action}${target !== "/" ? `?${new URLSearchParams({ returnTo: target })}` : ""}`;
}
