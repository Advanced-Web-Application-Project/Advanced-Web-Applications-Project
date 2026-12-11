import { safeReturnPath } from "../../../routes/returnPath.js";
export function readFilmContext(search) {
  const path = safeReturnPath("/films" + search);
  const params = new URL(
    path === "/screenings" ? "/films" : path,
    "http://rio.invalid",
  ).searchParams;
  return { q: params.get("q") ?? "", returnTo: params.get("returnTo") ?? "" };
}
export function filmPath(path, { q = "", returnTo = "" } = {}) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (returnTo) params.set("returnTo", returnTo);
  return safeReturnPath(path + (params.size ? "?" + params : ""));
}
