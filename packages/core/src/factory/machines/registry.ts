import type * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  agentPackages,
  agentRelease,
  agentVersion,
  compareVersions,
  NPM_REGISTRY,
  type AgentRelease,
} from "@lictory/machine-protocol/agent-versions";
import type { CodingTool } from "@lictory/machine-protocol/profiles";
import { tr } from "@lictory/core/i18n/text";

// What the npm registry says about the coding agents. Lictory asks nothing
// else there and downloads no package: machines do that.

const LIMIT = 64 * 1024 * 1024;
const STALE_MS = 60_000;
export type KnownRelease =
  (typeof s.codingAgentVersion.$inferSelect)["releases"][number];
// `releases`: all that are meant for everybody, the newest first.
export type Listing = {
  newest: string | null;
  stable: string | null;
  releases: KnownRelease[];
};

export type Ask = (path: string) => Promise<Record<string, unknown>>;
const said = (text: string) =>
  new DomainError("unavailable", text, undefined, "registry");
const registry = new URL(NPM_REGISTRY).host;

const read: Ask = async (path) => {
  let response: Response;
  try {
    response = await fetch(`${NPM_REGISTRY}/${path}`, {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw said(tr("{registry} does not answer.", { registry }));
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw said(
      tr("{registry} answered {status}.", {
        registry,
        status: response.status,
      }),
    );
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = response.body?.getReader();
    for (;;) {
      const chunk = await reader?.read();
      if (!chunk?.value) break;
      size += chunk.value.byteLength;
      if (size > LIMIT) {
        await reader?.cancel();
        break;
      }
      chunks.push(chunk.value);
    }
  } catch {
    throw said(tr("{registry} does not answer.", { registry }));
  }
  if (size > LIMIT) throw said(tr("{registry} sent too much.", { registry }));
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (value && typeof value === "object")
      return value as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw said(
    tr("{registry} did not send what a registry sends.", { registry }),
  );
};

type Manifest = {
  deprecated?: unknown;
  dist?: { integrity?: unknown };
  optionalDependencies?: Record<string, string>;
};
export function listing(found: Record<string, unknown>): Listing {
  const tags = (found["dist-tags"] ?? {}) as Record<string, unknown>;
  const times = (found.time ?? {}) as Record<string, unknown>;
  const regular = (v: unknown) => agentVersion.safeParse(v).data ?? null;
  const all = Object.entries((found.versions ?? {}) as Record<string, Manifest>)
    .flatMap(([version, { deprecated, dist }]) => {
      const release = agentRelease.omit({ parts: true }).safeParse({
        version,
        integrity: dist?.integrity,
        publishedAt: times[version],
      });
      return release.success && !deprecated ? [release.data] : [];
    })
    .toSorted((a, b) => compareVersions(b.version, a.version));
  const latest = regular(tags.latest);
  const stable = regular(tags.stable);
  const open = all.filter(
    (r) => !latest || compareVersions(r.version, latest) <= 0,
  );
  return {
    newest: open[0]?.version ?? null,
    stable: open.some((r) => r.version === stable) ? stable : null,
    releases: open,
  };
}

const encoded = (name: string) => name.replaceAll("/", "%2f");
const asked = new Map<string, { at: number; found: Promise<Listing> }>();
// A package's versions. Organizations that ask within a minute share one
// answer.
export function listVersions(tool: CodingTool, ask = read): Promise<Listing> {
  const path = encoded(agentPackages[tool].name);
  const load = () => ask(path).then(listing);
  if (ask !== read) return load();
  const now = Date.now();
  for (const [key, { at }] of asked) if (now - at > STALE_MS) asked.delete(key);
  let answer = asked.get(path);
  if (!answer) {
    answer = { at: now, found: load() };
    asked.set(path, answer);
    answer.found.catch(() => asked.delete(path));
  }
  return answer.found;
}

// One version with everything a machine checks before it installs it.
export async function readVersion(
  tool: CodingTool,
  version: string,
  ask = read,
): Promise<Pick<AgentRelease, "integrity" | "parts">> {
  const { name } = agentPackages[tool];
  const integrityOf = async (part: string, its: string) => {
    const found: Manifest = await ask(`${encoded(part)}/${its}`);
    return { found, integrity: String(found.dist?.integrity) };
  };
  const { found, integrity } = await integrityOf(name, version);
  const parts = await Promise.all(
    Object.entries(found.optionalDependencies ?? {}).flatMap(([part, spec]) => {
      // An alias names another package or version:
      // `npm:@openai/codex@1.2.3-linux-x64`.
      const [, alias, exact] =
        /^(?:npm:(.+)@)?(\d+\.\d+\.\d+[-+.\w]*)$/.exec(spec) ?? [];
      return exact && (part + exact).includes("linux")
        ? [
            integrityOf(alias ?? part, exact).then((r) => ({
              name: part,
              integrity: r.integrity,
            })),
          ]
        : [];
    }),
  );
  const release = agentRelease
    .omit({ publishedAt: true })
    .safeParse({ version, integrity, parts });
  if (!release.success)
    throw said(
      tr("{registry} does not list {name}@{version} in full.", {
        registry,
        name,
        version,
      }),
    );
  return release.data;
}
