import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, join, resolve } from "node:path";
import { env } from "@lictory/core/lib/env";
import type { HeadersList } from "@lictory/machine-protocol/workspaces";
import { activeLocale } from "@lictory/core/i18n/text";

// The workspace's page: the engine's web client, which Lictory serves as its own static files
// (scripts/workspace-client.ts, and a stage of the Dockerfile, take them out of the engine's image).
// What the machine sends is data to it. The agent can write all of that, and it shares Lictory's
// origin, so the rules here keep it from ever being a page or a script.

export const workspacePath = "/_workspace";
const appPath = workspacePath + "/app/";

type Client = { version: string; html: string; scripts: string };
let loaded: { directory: string; client: Client } | undefined;
/** Null where nobody put one. It can still come, in development. */
export function workspaceClient(): Client | null {
  const directory = resolve(
    env("WORKSPACE_CLIENT_DIR") ?? "apps/api/workspace-client",
  );
  if (loaded?.directory === directory) return loaded.client;
  try {
    const read = (name: string) => readFileSync(join(directory, name), "utf8");
    const { version } = JSON.parse(read("workspace.json")) as Client;
    const html = read("index.html");
    // The page's own inline scripts, each by what it says.
    const scripts = [...html.matchAll(/<script>([^]*?)<\/script>/g)]
      .map(([, code]) => createHash("sha256").update(code!).digest("base64"))
      .map((digest) => `'sha256-${digest}'`)
      .join(" ");
    loaded = { directory, client: { version, html, scripts } };
    return loaded.client;
  } catch {
    return null;
  }
}

const types: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

export const always = {
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
};

/** A file of the client. The same for everybody, so it needs no sign-in. */
export function sendClientFile(
  path: string,
  res: ServerResponse,
  origin: string,
) {
  const name = path.split("?", 1)[0]!.slice(appPath.length);
  if (
    !workspaceClient() ||
    !/^[\w@-][\w@.-]*(?:\/[\w@-][\w@.-]*)*$/.test(name) ||
    name.endsWith(".html")
  )
    return void res.writeHead(404, always).end();
  const file = join(loaded!.directory, name);
  const app = origin + appPath;
  let size: number;
  try {
    const found = statSync(file);
    if (!found.isFile()) throw new Error();
    size = found.size;
  } catch {
    return void res.writeHead(404, always).end();
  }
  res.writeHead(200, {
    ...always,
    "content-type": types[extname(name)] ?? "application/octet-stream",
    "content-length": size,
    "cache-control": name.startsWith("assets/")
      ? "public, max-age=31536000, immutable"
      : "public, max-age=3600",
    // A worker is held to the policy it comes with, not to its page's.
    "content-security-policy": `default-src 'none'; script-src ${app} 'wasm-unsafe-eval'; connect-src ${app} blob: data:; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  });
  createReadStream(file)
    .on("error", () => res.destroy())
    .pipe(res);
}

/** Scripts from the client's folder and nowhere else, and a way to this one session. */
export function pagePolicy(origin: string, sessionId: string, client: Client) {
  const app = origin + appPath;
  const session = `${origin}${workspacePath}/${sessionId}/`;
  const files = `${session}api/assets/`;
  return [
    "default-src 'none'",
    `script-src ${app} 'wasm-unsafe-eval' ${client.scripts}`,
    `worker-src ${app}`,
    `style-src ${app} 'unsafe-inline'`,
    `font-src ${app} data: blob:`,
    `img-src ${app} ${files} data: blob:`,
    `media-src ${files} data: blob:`,
    `connect-src ${app} ${session}api/ ${session}.well-known/ ${session.replace(/^http/, "ws")}ws data: blob:`,
    `frame-src ${files}`,
    `manifest-src ${app}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${origin}`,
  ].join("; ");
}

/** A page without scripts, for a person who cannot be let in. */
export function sendNotice(
  res: ServerResponse,
  origin: string,
  status: number,
  message: string,
  link: { href: string; text: string },
) {
  res
    .writeHead(status, {
      ...always,
      "cache-control": "no-store",
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors ${origin}`,
    })
    .end(
      `<!doctype html><html lang="${activeLocale()}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Lictory</title><style>:root{color-scheme:light dark}body{display:grid;place-items:center;min-height:100dvh;margin:0;padding:24px;box-sizing:border-box;font:14px/1.5 system-ui,sans-serif;text-align:center}</style><main><p role="alert">${message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</p><p><a href="${link.href}" target="_top">${link.text}</a></p></main></html>`,
    );
}

/** What the browser may be asking for when it reads something of the machine's. */
export const readable =
  /^(?:empty|document|iframe|image|audio|video|font|websocket)$/;

/** What the machine sent, so that a browser never runs it: a policy without scripts and without Lictory's origin. */
export function untrusted(headers: HeadersList, origin: string): HeadersList {
  const own = headers
    .filter(([k]) => k.toLowerCase() === "content-security-policy")
    .map(([, v]) => v);
  const [type = ""] = headers
    .filter(([k]) => k.toLowerCase() === "content-type")
    .map(([, v]) => v);
  const plain =
    !/^[\w.+-]+\/[\w.+-]+(?:;[^,]*)?$/.test(type) ||
    /script|css|wasm|manifest|xslt/i.test(type);
  return [
    ...headers.filter(([k]) => !/^content-(?:security-policy|type)$/i.test(k)),
    ["content-type", plain ? "text/plain; charset=utf-8" : type],
    ...own.map((v) => ["content-security-policy", v] as [string, string]),
    [
      "content-security-policy",
      `sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors ${origin}`,
    ],
    ...Object.entries({ ...always, "cache-control": "no-store" }),
  ];
}
