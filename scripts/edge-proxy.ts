// Local stand-in for the production reverse proxy (deploy/Caddyfile), used by
// browser tests and `bun run start:local`: one origin that serves the built SPA
// assets, the API (including its document handler), the analytics relay,
// Zero's WebSocket endpoint and the collaboration service's WebSocket
// (/collaboration), exactly as the production proxy routes them.
//
// Usage: bun scripts/edge-proxy.ts
// Env: EDGE_PORT (3001), PLATFORM_DIST_DIR (apps/platform/dist),
//      API_ORIGIN (http://localhost:3002), ZERO_ORIGIN (http://localhost:4848),
//      COLLABORATION_ORIGIN (http://localhost:3004)
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { extname, join, normalize } from "node:path";
import { createProxyServer } from "http-proxy-3";
import { env, envInteger } from "@lictory/core/lib/env";

const port = envInteger("EDGE_PORT") ?? 3001;
const dist = env("PLATFORM_DIST_DIR") ?? "apps/platform/dist";
const api = env("API_ORIGIN") ?? "http://localhost:3002";
const zero = env("ZERO_ORIGIN") ?? "http://localhost:4848";
const collaboration = env("COLLABORATION_ORIGIN") ?? "http://localhost:3004";
const workspaceDomain = env("WORKSPACE_DOMAIN");
const isWorkspace = (req: IncomingMessage) =>
  workspaceDomain &&
  req.headers.host
    ?.split(":")[0]
    ?.toLowerCase()
    .endsWith("." + workspaceDomain);
const isCollaboration = (pathname: string) =>
  pathname === "/collaboration" || pathname.startsWith("/collaboration/");

const types: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

// Like the production proxy, the API sees exactly one client address in
// X-Forwarded-For (Better Auth rate limits per address and ignores chains it
// cannot attribute). Locally the caller may name itself: browser tests give
// each scenario its own address so they do not share rate-limit buckets.
const proxy = createProxyServer({ xfwd: false });
function forwardedFor(req: IncomingMessage) {
  const claimed = req.headers["x-forwarded-for"];
  const first = (Array.isArray(claimed) ? claimed[0] : claimed)
    ?.split(",")[0]
    ?.trim();
  const peer = (req.socket.remoteAddress ?? "127.0.0.1").replace(
    /^::ffff:/,
    "",
  );
  req.headers["x-forwarded-for"] = (first === "" ? undefined : first) ?? peer;
  req.headers["x-forwarded-proto"] = "http";
  req.headers["x-forwarded-host"] = req.headers.host ?? `localhost:${port}`;
}
proxy.on("error", (_error, _req, res) => {
  if ("writeHead" in res && !res.headersSent) res.writeHead(502);
  res.end();
});

// Static files only: everything that is not a file goes to the API, which
// renders the SPA document for client routes.
function staticFile(pathname: string) {
  if (pathname === "/" || pathname.endsWith("/")) return null;
  const path = normalize(join(dist, decodeURIComponent(pathname)));
  if (!path.startsWith(normalize(dist))) return null;
  if (!existsSync(path) || !statSync(path).isFile()) return null;
  if (path.endsWith("index.html")) return null;
  return path;
}

const server = createServer((req, res) => {
  forwardedFor(req);
  const pathname = new URL(req.url ?? "/", "http://edge").pathname;
  if (isWorkspace(req)) return proxy.web(req, res, { target: api });
  if (pathname.startsWith("/zero/"))
    return proxy.web(req, res, { target: zero });
  if (isCollaboration(pathname))
    return proxy.web(req, res, { target: collaboration });
  if (pathname.startsWith("/api/zero/")) {
    res.writeHead(404).end();
    return;
  }
  if (pathname.startsWith("/api/") || pathname.startsWith("/relay/"))
    return proxy.web(req, res, { target: api });
  const file =
    req.method === "GET" || req.method === "HEAD" ? staticFile(pathname) : null;
  if (file) {
    // The build's Brotli and gzip copies, as the production proxy serves them.
    const accepted = String(req.headers["accept-encoding"] ?? "");
    const encoding = (["br", "gzip"] as const).find(
      (name) =>
        accepted.includes(name) &&
        existsSync(`${file}.${name === "br" ? "br" : "gz"}`),
    );
    res.writeHead(200, {
      "content-type": types[extname(file)] ?? "application/octet-stream",
      ...(encoding && { "content-encoding": encoding }),
      vary: "Accept-Encoding",
      // Build output carries content hashes in its names.
      "cache-control": pathname.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : pathname.startsWith("/brand/")
          ? "public, max-age=86400"
          : "public, max-age=3600",
    });
    if (req.method === "HEAD") return res.end();
    createReadStream(
      encoding ? `${file}.${encoding === "br" ? "br" : "gz"}` : file,
    ).pipe(res);
    return;
  }
  proxy.web(req, res, { target: api });
});
// Like the production proxy, only pages from this origin may open the sync
// and collaboration sockets (cross-site WebSocket hijacking).
server.on("upgrade", (req, socket, head) => {
  forwardedFor(req);
  const pathname = new URL(req.url ?? "/", "http://edge").pathname;
  // The API checks the workspace and sign-in origins. A machine presents
  // its credential instead and a browser Origin is forbidden there.
  if (
    isWorkspace(req) ||
    pathname === "/api/machine/v1/tunnel" ||
    pathname === "/api/machine/sign-in"
  )
    return proxy.ws(req, socket, head, { target: api });
  const origin = `http://${req.headers.host}`;
  if (req.headers.origin !== origin) socket.destroy();
  else if (pathname.startsWith("/zero/"))
    proxy.ws(req, socket, head, { target: zero });
  else if (isCollaboration(pathname))
    proxy.ws(req, socket, head, { target: collaboration });
  else socket.destroy();
});
server.listen(port, () =>
  console.log(
    `edge proxy on http://localhost:${port} (api ${api}, zero ${zero}, collaboration ${collaboration})`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => server.close(() => process.exit(0)));
