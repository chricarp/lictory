import { h } from "./dom";
import type { ShellApi, ShellState, UpdateState } from "../shared/ipc";

// Every installer of the newest stable release, and which ones it lacks.
const DOWNLOAD_URL = "https://lictory.com/download";

// The settings screen. It is built once and updated in place when the state
// changes, so focus and typed text survive updates.

function toggle(
  id: string,
  label: string,
  description: string | null,
  onChange: (checked: boolean) => void,
) {
  const input = h("input", {
    id,
    type: "checkbox",
    class: "switch",
    role: "switch",
    "aria-describedby": description ? `${id}-description` : undefined,
    on: { change: () => onChange(input.checked) },
  });
  const row = h(
    "div",
    { class: "setting" },
    h(
      "div",
      { class: "setting-text" },
      h("label", { htmlFor: id, class: "setting-label" }, label),
      description
        ? h("p", { id: `${id}-description`, class: "hint" }, description)
        : null,
    ),
    input,
  );
  return { row, input };
}

// A titled group of settings: the title above, the settings on a card.
function section(title: string, ...children: (Node | null)[]) {
  const id = `section-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return h(
    "section",
    { class: "settings-section", "aria-labelledby": id },
    h("h2", { id }, title),
    h("div", { class: "settings-card" }, ...children),
  );
}

function updateText(update: UpdateState) {
  switch (update.status) {
    case "unsupported":
      return update.reason;
    case "idle":
      return "Checks for updates in the background";
    case "checking":
      return "Checking for updates…";
    case "current":
      return "Up to date";
    case "downloading":
      return `Downloading update… ${update.percent}%`;
    case "ready":
      return `Version ${update.version} ready to install`;
    case "error":
      return update.message;
  }
}

export function renderSettings(initial: ShellState, api: ShellApi) {
  const set = (patch: unknown) => void api.updateSettings(patch);

  const notifications = toggle(
    "setting-notifications",
    "Desktop notifications",
    "Activity that needs you, from every server",
    (checked) => set({ notifications: checked }),
  );
  // Linux shows notifications through libnotify; without it nothing can.
  const notificationsUnsupported = h("p", {
    class: "setting-status warning",
    role: "status",
  });
  const sound = toggle("setting-sound", "Play a sound", null, (checked) =>
    set({ notificationSound: checked }),
  );
  const login = toggle(
    "setting-login",
    "Open at login",
    "Starts in the background",
    (checked) => set({ launchAtLogin: checked }),
  );
  const tray = toggle(
    "setting-tray",
    "Keep running when the window is closed",
    "Stays in the notification area. Quit from there.",
    (checked) => set({ closeToTray: checked }),
  );
  const autoUpdate = toggle(
    "setting-updates",
    "Download updates automatically",
    "Installed the next time Lictory starts",
    (checked) => set({ autoUpdate: checked }),
  );

  const updateStatus = h("p", { class: "setting-status", role: "status" });
  const checkButton = h(
    "button",
    {
      type: "button",
      class: "button",
      on: { click: () => api.checkForUpdates() },
    },
    "Check now",
  );
  const installButton = h(
    "button",
    {
      type: "button",
      class: "button primary",
      on: { click: () => api.installUpdate() },
    },
    "Restart to update",
  );
  const releases = h(
    "a",
    { href: DOWNLOAD_URL, target: "_blank", rel: "noreferrer", class: "link" },
    "Download the newest version",
  );

  const serverList = h("ul", { class: "server-list" });

  const version = h("p", { class: "hint" });

  const element = h(
    "main",
    { class: "screen settings", id: "main", tabIndex: -1 },
    h("h1", {}, "Settings"),
    section(
      "Notifications",
      notificationsUnsupported,
      notifications.row,
      sound.row,
    ),
    section("Window and startup", login.row, tray.row),
    section("Servers", serverList),
    section(
      "Updates",
      updateStatus,
      autoUpdate.row,
      h(
        "div",
        { class: "form-actions start" },
        checkButton,
        installButton,
        releases,
      ),
    ),
    section("About", version),
  );

  function update(state: ShellState) {
    const s = state.settings;
    const supported = state.notificationsSupported;
    notificationsUnsupported.hidden = supported;
    notificationsUnsupported.textContent = supported
      ? ""
      : state.platform === "linux"
        ? "Desktop notifications unavailable. Install libnotify (libnotify4 on Debian and Ubuntu) and a notification service, then restart Lictory."
        : "Desktop notifications unavailable on this computer.";
    notifications.input.checked = s.notifications && supported;
    notifications.input.disabled = !supported;
    sound.input.checked = s.notificationSound;
    sound.input.disabled = !s.notifications || !supported;
    login.input.checked = s.launchAtLogin;
    login.row.hidden = !state.launchAtLoginSupported;
    tray.input.checked = s.closeToTray;
    tray.row.hidden = state.platform === "darwin" || !state.trayAvailable;
    autoUpdate.input.checked = s.autoUpdate;

    const u = state.update;
    updateStatus.textContent = updateText(u);
    const unsupported = u.status === "unsupported";
    autoUpdate.row.hidden = unsupported;
    checkButton.hidden = unsupported;
    checkButton.disabled =
      u.status === "checking" || u.status === "downloading";
    installButton.hidden = u.status !== "ready";
    releases.hidden = !unsupported && u.status !== "error";

    serverList.replaceChildren(
      ...state.servers.map((server) =>
        h(
          "li",
          { class: "server-row" },
          h(
            "span",
            { class: "server-row-text" },
            h("span", { class: "setting-label" }, server.name),
            h("span", { class: "hint" }, server.origin),
          ),
          h(
            "button",
            {
              type: "button",
              class: "button",
              "aria-label": `Remove ${server.name}`,
              on: { click: () => api.removeServer(server.id) },
            },
            "Remove…",
          ),
        ),
      ),
      h(
        "li",
        {},
        h(
          "button",
          {
            type: "button",
            class: "button",
            on: { click: () => api.showScreen("add-server") },
          },
          "Add a server…",
        ),
      ),
    );

    version.textContent = `Lictory ${state.version} · ${state.platform === "darwin" ? "macOS" : state.platform === "win32" ? "Windows" : "Linux"}`;
  }

  update(initial);
  queueMicrotask(() => {
    element.focus();
  });
  return { element, update };
}
