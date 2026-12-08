import { useState } from "react";

// Deliberate customer/staff presentation copy; keep this component in sync.
export default function FilmPoster({
  title,
  artworkUrl,
  className = "film-poster",
}) {
  const [failedUrl, setFailedUrl] = useState(null);
  const placeholder = `${import.meta.env.BASE_URL}poster-placeholder.svg`;
  let source = artworkUrl;
  if (typeof source !== "string" || !source.trim()) source = placeholder;
  else if (
    /^\/api\/media\/posters\/(?:tmdb-)?[a-f0-9]{64}\.(?:jpg|png|webp)$/.test(
      source,
    )
  ) {
    const base = import.meta.env.VITE_API_BASE_URL || "/api";
    if (/^https?:\/\//.test(base)) source = new URL(source, base).href;
  }
  return (
    <img
      className={className}
      src={failedUrl === source ? placeholder : source}
      alt={`${title} poster`}
      width="400"
      height="600"
      loading="lazy"
      onError={() => setFailedUrl(source)}
    />
  );
}
