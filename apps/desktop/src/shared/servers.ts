import { isInAppPath, originOf, withoutFragment } from "./urls";

// The servers a person added, in the order of the server switcher. The file
// holds addresses and view preferences only: sign-ins live in each server's
// own browser session (its partition), never here.

// What a server said it is when it was added. Anyone can claim to be either,
// so it chooses labels and which servers the personal runner offers, never
// what a server's page may do.
export type ServerProduct = "lictory" | "shift";

export const productNames: Record<ServerProduct, string> = {
  lictory: "Lictory",
  shift: "Shift",
};

export type Server = {
  // Random; also names the server's persistent session partition, so
  // removing and adding a server again starts signed out.
  id: string;
  origin: string;
  product: ServerProduct;
  // The host, or the organization's name once its page reports one.
  name: string;
  // The organization the person uses on this server, as its page last
  // reported it (only when they belong to exactly one there).
  organization: string | null;
  addedAt: string;
  // The last in-app path without its fragment, reopened on the next launch.
  lastPath: string | null;
  zoomLevel: number;
};

export type ServersState = {
  servers: Server[];
  activeId: string | null;
};

export const MAX_SERVERS = 30;
const MAX_NAME = 60;

export const emptyServers: ServersState = { servers: [], activeId: null };

export function partitionFor(server: Pick<Server, "id">) {
  return `persist:server-${server.id}`;
}

export function defaultServerName(origin: string) {
  return new URL(origin).host;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A name to show: one line, no control characters, shortened.
function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
  return name || null;
}

const clampZoom = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(-3, Math.min(5, value))
    : 0;

const storedPath = (value: unknown) =>
  isInAppPath(value) ? withoutFragment(value) : null;

// Reads the stored file, keeping every valid entry of a damaged one.
export function normalizeServers(raw: unknown): ServersState {
  if (!isRecord(raw) || !Array.isArray(raw.servers)) return emptyServers;
  const servers: Server[] = [];
  const ids = new Set<string>();
  const origins = new Set<string>();
  for (const entry of raw.servers) {
    if (!isRecord(entry)) continue;
    const id = typeof entry.id === "string" ? entry.id : "";
    const origin =
      typeof entry.origin === "string" ? originOf(entry.origin) : null;
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(id) || !origin) continue;
    if (ids.has(id) || origins.has(origin)) continue;
    ids.add(id);
    origins.add(origin);
    servers.push({
      id,
      origin,
      // Files from before the app knew Shift do not say.
      product: entry.product === "shift" ? "shift" : "lictory",
      name:
        typeof entry.name === "string" && entry.name.trim()
          ? entry.name.trim().slice(0, MAX_NAME)
          : defaultServerName(origin),
      organization: cleanName(entry.organization),
      addedAt:
        typeof entry.addedAt === "string"
          ? entry.addedAt
          : new Date(0).toISOString(),
      lastPath: storedPath(entry.lastPath),
      zoomLevel: clampZoom(entry.zoomLevel),
    });
    if (servers.length === MAX_SERVERS) break;
  }
  const activeId =
    typeof raw.activeId === "string" && ids.has(raw.activeId)
      ? raw.activeId
      : (servers[0]?.id ?? null);
  return { servers, activeId };
}

export function findByOrigin(state: ServersState, origin: string) {
  return state.servers.find((s) => s.origin === origin);
}

// Adds a server and selects it. An origin already present is selected
// instead of being added twice.
export function addServer(
  state: ServersState,
  input: {
    id: string;
    origin: string;
    product: ServerProduct;
    name?: string;
    now: Date;
  },
): { state: ServersState; server: Server; added: boolean } {
  const existing = findByOrigin(state, input.origin);
  if (existing) {
    // What it says it is may have changed since; its old pages went with it.
    const server =
      existing.product === input.product
        ? existing
        : {
            ...existing,
            product: input.product,
            lastPath: null,
            name: withoutOrganization(existing),
            organization: null,
          };
    return {
      state: {
        servers: state.servers.map((s) => (s === existing ? server : s)),
        activeId: server.id,
      },
      server,
      added: false,
    };
  }
  if (state.servers.length >= MAX_SERVERS)
    throw new Error(
      `Lictory can keep up to ${MAX_SERVERS} servers. Remove one to add another.`,
    );
  const name = input.name?.trim().slice(0, MAX_NAME);
  const server: Server = {
    id: input.id,
    origin: input.origin,
    product: input.product,
    name:
      name === undefined || name === ""
        ? defaultServerName(input.origin)
        : name,
    organization: null,
    addedAt: input.now.toISOString(),
    lastPath: null,
    zoomLevel: 0,
  };
  return {
    state: { servers: [...state.servers, server], activeId: server.id },
    server,
    added: true,
  };
}

// Removing the active server selects its neighbour.
export function removeServer(state: ServersState, id: string): ServersState {
  const index = state.servers.findIndex((s) => s.id === id);
  if (index < 0) return state;
  const servers = state.servers.filter((s) => s.id !== id);
  const activeId =
    state.activeId === id
      ? (servers[Math.min(index, servers.length - 1)]?.id ?? null)
      : state.activeId;
  return { servers, activeId };
}

export function selectServer(state: ServersState, id: string): ServersState {
  return state.servers.some((s) => s.id === id)
    ? { ...state, activeId: id }
    : state;
}

export function moveServer(
  state: ServersState,
  id: string,
  offset: number,
): ServersState {
  const from = state.servers.findIndex((s) => s.id === id);
  if (from < 0) return state;
  const to = Math.max(0, Math.min(state.servers.length - 1, from + offset));
  if (to === from) return state;
  const servers = [...state.servers];
  const [moved] = servers.splice(from, 1);
  if (moved) servers.splice(to, 0, moved);
  return { ...state, servers };
}

export function updateServer(
  state: ServersState,
  id: string,
  patch: Partial<Pick<Server, "name" | "lastPath" | "zoomLevel">>,
): ServersState {
  return {
    ...state,
    servers: state.servers.map((s) =>
      s.id === id
        ? {
            ...s,
            ...(patch.name !== undefined
              ? {
                  name:
                    patch.name.trim().slice(0, MAX_NAME) ||
                    defaultServerName(s.origin),
                }
              : {}),
            ...(patch.lastPath !== undefined
              ? { lastPath: storedPath(patch.lastPath) }
              : {}),
            ...(patch.zoomLevel !== undefined
              ? { zoomLevel: clampZoom(patch.zoomLevel) }
              : {}),
          }
        : s,
    ),
  };
}

// A server is named after the organization its page reports, so two
// servers read as "Harborline Freight" and "Acme" rather than as hosts. A
// name the person chose is kept; without an organization (signed out of all,
// or a member of several there) the name goes back to the host.
export function nameFromOrganization(
  state: ServersState,
  id: string,
  organization: unknown,
): ServersState {
  const next = cleanName(organization);
  let changed = false;
  const servers = state.servers.map((s) => {
    if (s.id !== id) return s;
    const derived =
      s.name === defaultServerName(s.origin) || s.name === s.organization;
    const name = derived ? (next ?? defaultServerName(s.origin)) : s.name;
    if (name === s.name && next === s.organization) return s;
    changed = true;
    return { ...s, name, organization: next };
  });
  return changed ? { ...state, servers } : state;
}

// A server's name once it no longer says which organization it is for: one
// the person chose stays.
function withoutOrganization(server: Server) {
  return server.name === server.organization
    ? defaultServerName(server.origin)
    : server.name;
}

// Lictory and Shift servers side by side: only then is the product named.
export function hasBothProducts(servers: readonly Pick<Server, "product">[]) {
  return new Set(servers.map((s) => s.product)).size > 1;
}

// The servers the personal runner may work for: lictory-runner speaks only
// to Lictory.
export function runnerServers(state: ServersState) {
  return state.servers.filter((s) => s.product === "lictory");
}

// A server's name in menus, the tray and notifications. One organization
// may have the same name in both products, so the product is added then,
// with the host, because the server alone says which product it is.
export function serverLabel(
  server: Pick<Server, "name" | "origin" | "product">,
  servers: readonly Pick<Server, "product">[],
) {
  if (!hasBothProducts(servers)) return server.name;
  const host = defaultServerName(server.origin);
  const product = productNames[server.product];
  return server.name === host
    ? `${host} (${product})`
    : `${server.name} (${product}, ${host})`;
}

// ⌘1…⌘9 (Ctrl on Windows and Linux) open the server at that position in the
// switcher, as in Slack.
export function serverForShortcut(
  state: ServersState,
  digit: number,
): Server | undefined {
  if (!Number.isInteger(digit) || digit < 1 || digit > 9) return undefined;
  return state.servers[digit - 1];
}

// Two letters for the switcher: the first letters of the name's first two
// words, or its first two letters. A name that is an address with nothing to
// abbreviate (127.0.0.1:3000, [::1], localhost) has none: "12" would read as
// a count beside the unread badge, so the switcher draws a server glyph.
export function initials(name: string): string {
  const host = name.replace(/^https?:\/\//, "").replace(/:\d+$/, "");
  if (/^(\d{1,3}(\.\d{1,3}){3}|\[[\da-f:.]+\]|localhost)$/i.test(host))
    return "";
  const words = name
    .replace(/^https?:\/\//, "")
    .split(/[\s.\-_:]+/)
    .filter(Boolean);
  const first = words[0] ?? "?";
  const second = words[1];
  const letters =
    second &&
    /^[a-z]/i.test(second) &&
    !/^(com|org|net|io|dev|app|local|localhost)$/i.test(second)
      ? `${first[0]}${second[0]}`
      : first.slice(0, 2);
  return letters.toUpperCase();
}
