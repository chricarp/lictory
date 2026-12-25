import { net, type Session } from "electron";
import { redirectRefusal, type ProbeFetch } from "../shared/server-address";

const MAX_REDIRECTS = 5;

// The probe's fetch. Electron's own does not say which address answered
// (its `Response.url` is empty) and follows every redirect; this one reports
// the last address and stops at a redirect that is not allowed, which it
// returns as the answer without asking its target.
export const probeFetch =
  (session: Session): ProbeFetch =>
  (url, { signal }) =>
    new Promise((resolve, reject) => {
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
      request.on("redirect", (status, _method, target) => {
        const refused = redirectRefusal(at, target);
        at = target;
        redirects += 1;
        if (!refused && redirects <= MAX_REDIRECTS) request.followRedirect();
        else
          resolve({
            status,
            url: at,
            headers: { get: () => null },
            json: () => Promise.resolve(null),
          });
      });
      request.on("response", (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            url: at,
            headers: {
              get: (name) => [response.headers[name] ?? []].flat()[0] ?? null,
            },
            json: async () =>
              JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown,
          }),
        );
      });
      request.on("error", reject);
      request.end();
    });
