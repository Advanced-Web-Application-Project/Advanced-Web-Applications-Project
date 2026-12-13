let loading;
export function loadYouTube() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    let owned = false,
      script = document.getElementById("rio-youtube-api");
    const cleanup = () => {
      clearTimeout(timer);
      if (window.onYouTubeIframeAPIReady === ready)
        window.onYouTubeIframeAPIReady = previous;
    };
    const fail = () => {
      cleanup();
      if (owned) script?.remove();
      loading = null;
      reject(Error("Trailer player unavailable"));
    };
    const ready = () => {
      cleanup();
      try {
        previous?.();
      } finally {
        if (window.YT?.Player) resolve(window.YT);
        else fail();
      }
    };
    const timer = setTimeout(fail, 8000);
    window.onYouTubeIframeAPIReady = ready;
    if (!script) {
      owned = true;
      script = document.createElement("script");
      script.id = "rio-youtube-api";
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = fail;
      document.head.append(script);
    }
  });
  return loading;
}
