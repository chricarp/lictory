import { net, type Session } from "electron";
import { redirectRefusal, type ProbeFetch } from "../shared/server-address";

const MAX_REDIRECTS = 5;
const MAX_BODY = 1024 * 1024;

// The probe's fetch. Electron's own does not say which address answered
// (its `Response.url` is empty) and follows every redirect; this one reports
// the last address and never asks one it was not allowed to be sent to. It
// reads JSON only, up to a limit: any address may be typed. `cancelled` ends
// it early.
export const probeFetch =
  (session: Session, cancelled: AbortSignal): ProbeFetch =>
  (url, init) =>
    new Promise((resolve, reject) => {
      const signal = AbortSignal.any([cancelled, init.signal]);
      if (signal.aborted) return reject(new Error("aborted"));
      let at = url;
      let redirects = 0;
      const request = net.request({
        url,
        session,
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      signal.addEventListener("abort", () => {
        request.abort();
        reject(new Error("aborted"));
      });
      request.on("redirect", (_status, _method, target) => {
        const refused = redirectRefusal(at, target);
        redirects += 1;
        // Without followRedirect, Electron ends the request.
        if (refused) reject(refused);
        else if (redirects > MAX_REDIRECTS)
          reject(new Error("net::ERR_TOO_MANY_REDIRECTS"));
        else {
          at = target;
          request.followRedirect();
        }
      });
      request.on("response", (response) => {
        const contentType =
          [response.headers["content-type"] ?? []].flat()[0] ?? null;
        const answer = (text: string | null) =>
          resolve({
            status: response.statusCode,
            url: at,
            contentType,
            text,
          });
        response.on("error", reject);
        response.on("aborted", () => reject(new Error("net::ERR_ABORTED")));
        if (!contentType?.toLowerCase().includes("json")) {
          answer(null);
          request.abort();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("end", () =>
          answer(Buffer.concat(chunks).toString("utf8")),
        );
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_BODY) {
            answer(null);
            request.abort();
          } else chunks.push(chunk);
        });
      });
      request.on("error", reject);
      request.end();
    });
