import { codeHostFetch, selfManagedOrigin } from "@lictory/core/code/egress";
import type { SessionWorkspace } from "@lictory/core/factory/ports";
import { tr } from "@lictory/core/i18n/text";

const failed = () =>
  new Error(tr("The code host did not confirm checkpoint removal."));
const packet = (line: string) =>
  (Buffer.byteLength(line) + 4).toString(16).padStart(4, "0") + line;

// These are not branches. Receive-pack deletes a ref only if its old
// object id still matches, even when two workers collect the same session.
export async function removeCheckpoints(
  workspace: SessionWorkspace,
  id: string,
  through: number,
) {
  const { auth } = workspace;
  if (!auth) throw failed();
  const url = selfManagedOrigin(workspace.url, "code host");
  const authorization =
    "Basic " +
    Buffer.from(auth.username + ":" + auth.password).toString("base64");
  async function request(path: string, body?: string) {
    const response = await codeHostFetch(url + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization,
        ...(body && {
          "Content-Type": "application/x-git-receive-pack-request",
        }),
      },
      body,
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw failed();
    }
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    const reader = response.body.getReader();
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 16 * 1024 * 1024) {
        await reader.cancel();
        throw failed();
      }
      chunks.push(part.value);
    }
    return Buffer.concat(chunks).toString();
  }
  const text = await request("/info/refs?service=git-receive-pack");
  if (!text.includes("# service=git-receive-pack")) throw failed();
  const refs = [
    ...text.matchAll(
      /([0-9a-f]{40}|[0-9a-f]{64}) (refs\/lictory\/([a-zA-Z0-9-]+)\/(\d+)\/(?:\d+|member\/[\w%!'()-]+))(?=\0|\n)/g,
    ),
  ].filter((m) => m[3] === id && Number(m[4]) <= through);
  if (!refs.length) return;
  if (!text.includes("delete-refs") || !text.includes("report-status"))
    throw failed();
  const body =
    refs
      .map((m, i) =>
        packet(
          m[1] +
            " " +
            "0".repeat(m[1]!.length) +
            " " +
            m[2] +
            (i === 0 ? "\0report-status" : "") +
            "\n",
        ),
      )
      .join("") + "0000";
  const report = await request("/git-receive-pack", body);
  if (!refs.every((m) => report.includes("ok " + m[2] + "\n"))) throw failed();
}
