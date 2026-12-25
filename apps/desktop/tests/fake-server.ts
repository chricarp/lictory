import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

// A stand-in for a Lictory server or a Shift hub: the public endpoint the
// desktop app probes, and a page that uses the desktop bridge the way the web
// app's lib/desktop-bridge.ts does. Enough to prove the shell end to end without
// starting the whole stack.

const page = (shift: boolean) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Fake Lictory</title></head>
<body>
  <h1>Fake Lictory</h1>
  <p id="bridge"></p>
  <p id="navigated">none</p>
  <p id="started"></p>
  <a id="external" href="https://example.com/docs">External docs</a>
  <a id="file" href="file:///etc/hosts">A file</a>
  <script>
    const bridge = window.lictoryDesktop;
    document.getElementById("bridge").textContent = bridge
      ? "bridge:" + bridge.platform + ":" + typeof bridge.notify
      : "no bridge";
    // Like Shift, which reads a one-use token once, when it starts.
    document.getElementById("started").textContent = location.hash;
    window.nodeVisible = typeof require + "/" + typeof process;
    if (bridge) {
      // Like the web app's router: the URL follows. Shift has no listener.
      if (!${shift}) bridge.onNavigate((path) => {
        history.pushState({}, "", path);
        document.getElementById("navigated").textContent = path;
      });
      bridge.setBadge(3);
    }
  </script>
</body></html>`;

// `shift`: the hub says it is Shift, at the origin the function returns for
// its port; a liar names somebody else's. `redirect`: every address leads to
// the same path there.
export type FakeServerOptions = {
  shift?: (port: number) => string;
  redirect?: string;
};

function handle(
  request: IncomingMessage,
  response: ServerResponse,
  { shift, redirect }: FakeServerOptions,
) {
  if (redirect) {
    response.writeHead(302, { Location: `${redirect}${request.url}` });
    response.end();
    return;
  }
  const json = (status: number, body: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (request.url === "/api/session" && !shift)
    return json(200, {
      user: null,
      providers: { google: false, microsoft: false, oidc: false },
      signIn: { password: true, ssoName: null, signUpMode: "invite" },
    });
  if (request.url === "/api/v1/instance" && shift)
    return json(200, {
      product: "shift",
      name: "Lictory Shift",
      version: "0.1.0",
      origin: shift(request.socket.localPort!),
      needsSetup: false,
      signIn: { password: true, oidc: [] },
    });
  if (request.url?.startsWith("/api/"))
    return json(404, { error: "Not found" });
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(page(!!shift));
}

async function listen(port: number, options: FakeServerOptions) {
  const server: Server = createServer((request, response) =>
    handle(request, response, options),
  );
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
  return server;
}

// `stop` and `start` take the server down and up again on the same port.
export async function startFakeServer(options: FakeServerOptions = {}) {
  let server: Server | null = await listen(0, options);
  const { port } = server.address() as AddressInfo;
  const stop = async () => {
    const current = server;
    server = null;
    if (!current) return;
    current.closeAllConnections();
    await new Promise<void>((resolve) => current.close(() => resolve()));
  };
  return {
    origin: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    stop,
    start: async () => {
      server ??= await listen(port, options);
    },
    close: stop,
  };
}
