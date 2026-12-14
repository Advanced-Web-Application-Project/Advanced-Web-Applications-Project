const validId = (value) =>
  /^[1-9]\d*$/.test(value) && Number(value) <= 2147483647;
function internalUrl(value) {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    [...value].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    ) ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  )
    return null;
  try {
    const url = new URL(value, "http://rio.invalid");
    return url.hash || url.origin !== "http://rio.invalid" ? null : url;
  } catch {
    return null;
  }
}
function screeningPath(value) {
  const url = internalUrl(value);
  if (!url) return null;
  const match =
    /^\/screenings\/(\d+)(?:\/(?:edit|bookings|reserve(?:\/(?:details|review|confirmation))?))?$/.exec(
      url.pathname,
    );
  if (
    url.pathname !== "/screenings" &&
    url.pathname !== "/screenings/new" &&
    (!match || !validId(match[1]))
  )
    return null;
  const seen = new Set();
  for (const [key, item] of url.searchParams) {
    if (seen.has(key)) return null;
    seen.add(key);
    if (
      ["cityId", "screenId"].includes(key)
        ? !validId(item)
        : key === "view"
          ? item !== "archive"
          : ["dateFrom", "dateTo"].includes(key)
            ? !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(item)
            : true
    )
      return null;
  }
  return url.pathname + url.search;
}
export function safeReturnPath(value) {
  if (value === "/prices" || value === "/dashboard" || value === "/showcase")
    return value;
  const screening = screeningPath(value);
  if (screening) return screening;
  const url = internalUrl(value);
  if (!url) return "/screenings";
  const account = /^\/staff-accounts(?:\/(new|[1-9]\d*))?$/.exec(url.pathname);
  if (account) {
    if (account[1] && account[1] !== "new" && !validId(account[1]))
      return "/screenings";
    const seen = new Set();
    for (const [key, item] of url.searchParams) {
      if (
        account[1] ||
        seen.has(key) ||
        (key === "q"
          ? item.length > 200 ||
            [...item].some(
              (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
            )
          : key === "after"
            ? !validId(item)
            : true)
      )
        return "/screenings";
      seen.add(key);
    }
    return url.pathname + url.search;
  }
  const review =
    /^\/films\/imports(?:\/(discovery|import)\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}))?$/.exec(
      url.pathname,
    );
  if (review) {
    const seen = new Set();
    const kind = review[1] ?? url.searchParams.get("kind") ?? "discovery";
    if (!["discovery", "import"].includes(kind)) return "/screenings";
    for (const [key, item] of url.searchParams) {
      if (seen.has(key)) return "/screenings";
      seen.add(key);
      if (
        key === "kind"
          ? review[1] || !["discovery", "import"].includes(item)
          : key === "cursor"
            ? !/^[A-Za-z0-9_-]{1,256}$/.test(item)
            : key === "after"
              ? !review[1] ||
                !/^[1-9]\d{0,15}$/.test(item) ||
                !Number.isSafeInteger(Number(item))
              : key === "status"
                ? !review[1] ||
                  !(
                    kind === "discovery"
                      ? ["pending", "included", "excluded"]
                      : [
                          "pending",
                          "failed",
                          "inserted",
                          "updated",
                          "skipped",
                          "needs-review",
                        ]
                  ).includes(item)
                : key === "q"
                  ? item.length > 200 ||
                    [...item].some(
                      (char) =>
                        char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
                    )
                  : key === "view"
                    ? item !== "archive"
                    : key === "returnTo"
                      ? item.length > 512 || !screeningPath(item)
                      : true
      )
        return "/screenings";
    }
    return url.pathname + url.search;
  }
  const match = /^\/films\/(\d+)\/edit$/.exec(url.pathname);
  if (
    url.pathname !== "/films" &&
    url.pathname !== "/films/new" &&
    (!match || !validId(match[1]))
  )
    return "/screenings";
  const seen = new Set();
  for (const [key, item] of url.searchParams) {
    if (seen.has(key)) return "/screenings";
    seen.add(key);
    if (
      key === "q"
        ? item.length > 200 ||
          [...item].some(
            (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
          )
        : key === "view"
          ? item !== "archive"
          : key === "returnTo"
            ? item.length > 512 || !screeningPath(item)
            : true
    )
      return "/screenings";
  }
  return url.pathname + url.search;
}
