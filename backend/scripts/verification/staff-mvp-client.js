// Test-only HTTP transport. Secrets stay in memory and never enter evidence.
export function createMvpRequest(apiOrigin, staffOrigin) {
  return async function request(
    path,
    { method = "GET", body, session, headers = {}, origin = staffOrigin } = {},
  ) {
    const response = await fetch(apiOrigin + "/api" + path, {
      method,
      headers: {
        Origin: origin,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(session
          ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf }
          : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    return {
      status: response.status,
      body: await response.json(),
      cookie: response.headers.get("set-cookie")?.split(";")[0],
    };
  };
}
