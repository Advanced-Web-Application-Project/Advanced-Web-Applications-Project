import { posterError, POSTER_MAX_BYTES } from "./posterStorage.js";

export async function downloadTmdbPoster(
  urlValue,
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  const url = new URL(validateTmdbPosterSource(urlValue));
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), timeoutMs);
  let reader;
  try {
    const response = await fetchImpl(url.href, {
      redirect: "error",
      signal: controller.signal,
      headers: { Accept: "image/jpeg,image/png,image/webp" },
    });
    if (
      !response.ok ||
      !response.body ||
      Number(response.headers.get("Content-Length")) > POSTER_MAX_BYTES
    )
      throw Error();
    reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > POSTER_MAX_BYTES) throw Error();
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } catch {
    throw posterError(
      502,
      "TMDB_POSTER_UNAVAILABLE",
      "TMDB poster download failed; the retained poster was not changed.",
    );
  } finally {
    clearTimeout(timer);
    await reader?.cancel().catch(() => {});
  }
}

export function validateTmdbPosterSource(urlValue) {
  let url;
  try {
    url = new URL(urlValue);
    if (
      url.origin !== "https://image.tmdb.org" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^\/t\/p\/w500\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(url.pathname)
    )
      throw Error();
  } catch {
    throw posterError(
      400,
      "INVALID_POSTER_SOURCE",
      "Poster source must be an approved TMDB w500 image.",
    );
  }
  return url.href;
}
