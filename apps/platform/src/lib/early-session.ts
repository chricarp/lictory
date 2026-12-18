// Every page starts with the session check (lib/session), which the router
// would send only once the application's code has downloaded and run. The
// document sends the same request at once instead (an inline script, like
// lib/load-recovery), so it travels beside the code; the first check takes
// its response; later checks fetch as before.

export const sessionRequest = {
  url: "/api/session",
  init: {
    cache: "no-store",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  } satisfies RequestInit,
};

export const earlySessionKey = "__lictorySession";

// Runs as an inline script: self-contained, no imports, no closures over
// module scope (vite.config.ts inlines its source).
export function startSessionCheck(key: string, url: string, init: RequestInit) {
  const request = fetch(url, init);
  // The check consumes it; until then a failure is not unhandled.
  request.catch(() => undefined);
  (globalThis as unknown as Record<string, unknown>)[key] = request;
}

export const earlySessionScript = `(${startSessionCheck.toString()})(${JSON.stringify(earlySessionKey)},${JSON.stringify(sessionRequest.url)},${JSON.stringify(sessionRequest.init)});`;

/** The document's early session request, once; undefined after that. */
export function takeEarlySession(): Promise<Response> | undefined {
  const holder = globalThis as unknown as Record<string, unknown>;
  const request = holder[earlySessionKey];
  if (!(request instanceof Promise)) return undefined;
  delete holder[earlySessionKey];
  return request as Promise<Response>;
}
