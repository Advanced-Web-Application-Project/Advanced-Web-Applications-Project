import { PROVIDER_PROBES } from "./provider-runtime.js";

export const PROVIDER_CSP =
  "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src 'none'; media-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

// Served only by an explicitly provider-blocked local verification gateway.
// Actual browser policy violations are collected; a probe is not a fake API.
export async function handleProviderProbe(req, res, onRequest) {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  if (req.method === "GET" && path === "/__provider-probe") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      '<!doctype html><html lang="en"><title>RIO provider denial probes</title><h1>RIO provider denial probes</h1><p>Each row records a browser policy denial, not provider availability.</p><ul id="results"></ul><script src="/__provider-probe.js"></script></html>',
    );
    return true;
  }
  if (req.method === "GET" && path === "/__provider-probe.js") {
    res.setHeader("Content-Type", "text/javascript");
    res.end(`document.addEventListener('securitypolicyviolation', event => {
      try {
        const row = {host:new URL(event.blockedURI).hostname,directive:event.effectiveDirective};
        const item = document.createElement('li');
        item.textContent = row.host + ': ' + row.directive;
        document.getElementById('results').appendChild(item);
        fetch('/__provider-report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(row)}).catch(()=>{});
      } catch {}
    });
    for (const address of ${JSON.stringify(PROVIDER_PROBES)}) fetch(address).catch(()=>{});
    const image = new Image(); image.src = ${JSON.stringify(PROVIDER_PROBES[1])}; document.body.appendChild(image);
    const frame = document.createElement('iframe'); frame.src = 'https://www.youtube.com/embed/verification'; document.body.appendChild(frame);`);
    return true;
  }
  if (req.method === "POST" && path === "/__provider-report") {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 2048) {
        res.writeHead(413);
        res.end();
        return true;
      }
    }
    try {
      const row = JSON.parse(body);
      if (
        PROVIDER_PROBES.some((url) => new URL(url).hostname === row.host) &&
        ["connect-src", "img-src", "frame-src"].includes(row.directive)
      ) {
        onRequest({
          providerDenied: true,
          host: row.host,
          directive: row.directive,
        });
      }
    } catch {
      /* Invalid reports confer no verification evidence. */
    }
    res.writeHead(204);
    res.end();
    return true;
  }
  return false;
}
