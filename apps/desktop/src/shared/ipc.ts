import type { Settings } from "./settings";

// Messages between the main process and its two kinds of pages: a server's
// page (through the desktop bridge, preload/web.ts) and the app's own shell
// page (the top bar and local screens, preload/shell.ts). The main
// process checks every sender before acting on a message.

export const WEB = {
  notify: "lictory:notify",
  setBadge: "lictory:set-badge",
  navigate: "lictory:navigate",
  // Whether the page's browser sees a network (navigator.onLine).
  online: "lictory:online",
  organization: "lictory:organization",
  // The page asks for one of the app's own screens (PAGE_SCREENS).
  showScreen: "lictory:show-screen",
} as const;

export const SHELL = {
  state: "shell:state",
  changed: "shell:changed",
  addServer: "shell:add-server",
  selectServer: "shell:select-server",
  serverMenu: "shell:server-menu",
  showScreen: "shell:show-screen",
  appMenu: "shell:app-menu",
  retry: "shell:retry",
  removeServer: "shell:remove-server",
  back: "shell:back",
  forward: "shell:forward",
  updateSettings: "shell:update-settings",
  installUpdate: "shell:install-update",
  checkForUpdates: "shell:check-for-updates",
} as const;

// The app's own screens a person opens over a server's page, and which of
// them a server's page may ask for.
export const LOCAL_SCREENS = ["servers", "add-server", "settings"] as const;
export type LocalScreen = (typeof LOCAL_SCREENS)[number];
export const PAGE_SCREENS = ["servers", "settings"] as const;

// A screen of the shell page shown instead of a server's view.
export type Screen =
  | { kind: "server" }
  | { kind: "welcome" }
  | { kind: LocalScreen }
  | {
      kind: "error";
      serverId: string;
      // What happened and what to do next, in plain words; the technical
      // cause (a network error code) apart.
      message: string;
      next: string;
      detail: string | null;
    };

export type ShellServer = {
  id: string;
  name: string;
  origin: string;
  host: string;
  unread: number;
  loading: boolean;
  // Its page reports that this computer has no network.
  offline: boolean;
  shortcut: string | null;
};

export type UpdateState =
  | { status: "unsupported"; reason: string }
  | { status: "idle" | "checking" | "current" }
  | { status: "downloading"; percent: number }
  | { status: "ready"; version: string }
  | { status: "error"; message: string };

export type ShellState = {
  platform: NodeJS.Platform;
  version: string;
  servers: ShellServer[];
  activeId: string | null;
  screen: Screen;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  settings: Settings;
  // Whether this computer can show native notifications at all (Linux
  // needs libnotify).
  notificationsSupported: boolean;
  // Windows and Linux: whether a tray is available for closeToTray.
  trayAvailable: boolean;
  launchAtLoginSupported: boolean;
  update: UpdateState;
};

export type AddServerResult =
  | { ok: true; serverId: string }
  | { ok: false; error: string; detail?: string };

export type ShellApi = {
  state(): Promise<ShellState>;
  onChange(listener: (state: ShellState) => void): () => void;
  addServer(address: string): Promise<AddServerResult>;
  selectServer(id: string): void;
  serverMenu(id: string): void;
  showScreen(screen: LocalScreen | "server"): void;
  // Windows draws no menu bar: its top bar opens the menu at this point.
  appMenu(x: number, y: number): void;
  retry(id: string): void;
  removeServer(id: string): void;
  back(): void;
  forward(): void;
  updateSettings(patch: unknown): Promise<ShellState>;
  checkForUpdates(): void;
  installUpdate(): void;
};

declare global {
  interface Window {
    lictoryShell?: ShellApi;
  }
}
