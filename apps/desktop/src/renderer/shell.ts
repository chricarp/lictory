import { h, icon, icons, logo } from "./dom";
import { renderServers } from "./servers";
import { renderSettings } from "./settings";
import type { Screen, ShellState } from "../shared/ipc";

// The shell page: the top bar and the local screens (welcome, servers, add a
// server, settings, a server that cannot load). A server's page is a separate
// view the main process places over the content area, so this page never sees
// it.

const api = window.lictoryShell!;
const root = document.getElementById("app")!;

let state: ShellState | null = null;
let screenKey = "";
let screenUpdate: ((state: ShellState) => void) | null = null;

const isLocal = (state: ShellState) =>
  state.screen.kind === "servers" ||
  state.screen.kind === "add-server" ||
  state.screen.kind === "settings";

const count = (unread: number) => (unread > 99 ? "99+" : String(unread));

// News on a server that is not in front shows only while there is some: it
// opens that server, or the list when several have news.
function elsewhere(current: ShellState) {
  const others = current.servers.filter(
    (s) => s.id !== current.activeId && s.unread,
  );
  const [first] = others;
  if (!first || isLocal(current)) return null;
  const single = others.length === 1;
  const total = count(others.reduce((sum, s) => sum + s.unread, 0));
  const name = single ? first.name : "Other servers";
  return h(
    "button",
    {
      type: "button",
      class: "topbar-elsewhere",
      "data-key": "elsewhere",
      on: {
        click: () =>
          single ? api.selectServer(first.id) : api.showScreen("servers"),
      },
    },
    h("span", { class: "topbar-elsewhere-name" }, name),
    " ",
    h(
      "span",
      { class: "count" },
      total,
      h("span", { class: "sr-only" }, " unread"),
    ),
  );
}

function topBar(current: ShellState) {
  const onServer = current.screen.kind === "server";
  // A local screen opened over a server: Back returns to it.
  const over = isLocal(current) && current.servers.length > 0;
  const active = current.servers.find((s) => s.id === current.activeId);
  const title =
    current.screen.kind === "settings"
      ? "Settings"
      : current.screen.kind === "servers"
        ? "Servers"
        : current.screen.kind === "add-server" ||
            current.screen.kind === "welcome"
          ? "Add a server"
          : current.screen.kind === "error"
            ? (active?.name ?? "Lictory")
            : current.title;
  return h(
    "header",
    { class: `topbar platform-${current.platform}` },
    // Windows draws no menu bar under a title bar of our own.
    current.platform === "win32"
      ? h(
          "button",
          {
            type: "button",
            class: "icon-button",
            "data-key": "menu",
            "aria-label": "Menu",
            "aria-haspopup": "menu",
            title: "Menu",
            on: {
              click: (event) => {
                const button = event.currentTarget as HTMLElement;
                const box = button.getBoundingClientRect();
                api.appMenu(box.left, box.bottom);
              },
            },
          },
          icon(icons.menu),
        )
      : null,
    // On first launch, or when a server cannot load, there is nowhere to go:
    // the arrows keep their place but are not shown.
    h(
      "div",
      { class: onServer || over ? "topbar-nav" : "topbar-nav idle" },
      h(
        "button",
        {
          type: "button",
          class: "icon-button",
          "data-key": "back",
          "aria-label": "Back",
          title: "Back",
          disabled: !over && (!onServer || !current.canGoBack),
          on: {
            click: () => (over ? api.showScreen("server") : api.back()),
          },
        },
        icon(icons.back),
      ),
      h(
        "button",
        {
          type: "button",
          class: "icon-button",
          "data-key": "forward",
          "aria-label": "Forward",
          title: "Forward",
          disabled: !onServer || !current.canGoForward,
          on: { click: () => api.forward() },
        },
        icon(icons.forward),
      ),
    ),
    h(
      "div",
      { class: "topbar-title" },
      h("span", { class: "topbar-page" }, title),
      onServer &&
        active &&
        current.servers.length > 1 &&
        !title.includes(active.name)
        ? h("span", { class: "topbar-server" }, active.name)
        : null,
      onServer && active?.loading && !active.offline
        ? h("span", {
            class: "spinner",
            role: "status",
            "aria-label": "Loading",
          })
        : null,
    ),
    onServer && active?.offline
      ? h(
          "span",
          {
            class: "topbar-status",
            "data-status": "offline",
            title: offlineText,
          },
          icon(icons.offline, 14),
          "Offline",
        )
      : null,
    elsewhere(current),
  );
}

const offlineText =
  "This computer is offline. Lictory reconnects when the network is back.";

// One live region for the top bar, which is rebuilt on every change: says
// when the server in front loses or gets back its network.
const announcer = h("p", { class: "sr-only", role: "status" });
let announcedOffline = false;
function announce(current: ShellState) {
  const active = current.servers.find((s) => s.id === current.activeId);
  const offline = current.screen.kind === "server" && !!active?.offline;
  if (offline === announcedOffline) return;
  announcedOffline = offline;
  announcer.textContent = offline ? offlineText : "Back online.";
}

// The address form of the welcome and add-a-server screens.
function addServerForm(current: ShellState, welcome: boolean) {
  const error = h("p", { class: "form-error", role: "alert" });
  const detail = h("p", { class: "hint detail" });
  const input = h("input", {
    id: "server-address",
    class: "input",
    type: "text",
    inputMode: "url",
    autocomplete: "url",
    spellcheck: false,
    placeholder: "lictory.example.com",
    required: true,
    "aria-describedby": "server-address-hint",
  });
  const submit = h(
    "button",
    { type: "submit", class: "button primary" },
    "Connect",
  );
  const form = h(
    "form",
    {
      class: "connect-form",
      on: {
        submit: (event) => {
          event.preventDefault();
          error.textContent = "";
          detail.textContent = "";
          submit.disabled = true;
          input.setAttribute("aria-invalid", "false");
          submit.textContent = "Checking…";
          void api.addServer(input.value).then((result) => {
            submit.disabled = false;
            submit.textContent = "Connect";
            if (!result.ok) {
              error.textContent = result.error;
              detail.textContent = result.detail
                ? `Details: ${result.detail}`
                : "";
              input.setAttribute("aria-invalid", "true");
              input.focus();
            }
          });
        },
      },
    },
    h("label", { class: "label", htmlFor: "server-address" }, "Server address"),
    input,
    h(
      "p",
      { class: "hint", id: "server-address-hint" },
      "The address you open Lictory at in your browser",
    ),
    error,
    detail,
    h(
      "div",
      { class: "form-actions" },
      !welcome && current.servers.length
        ? h(
            "button",
            {
              type: "button",
              class: "button",
              on: { click: () => api.showScreen("server") },
            },
            "Cancel",
          )
        : null,
      submit,
    ),
  );
  queueMicrotask(() => input.focus());
  return form;
}

function welcomeScreen(current: ShellState, welcome: boolean) {
  return h(
    "main",
    { class: "screen centered", id: "main", tabIndex: -1 },
    h(
      "section",
      { class: "card", "aria-labelledby": "connect-title" },
      h("div", { class: "brand" }, logo(36)),
      h(
        "h1",
        { id: "connect-title" },
        welcome ? "Connect to your Lictory server" : "Add a server",
      ),
      welcome
        ? h("p", { class: "lead" }, "Ask your administrator for the address.")
        : null,
      addServerForm(current, welcome),
    ),
  );
}

function errorScreen(
  current: ShellState,
  screen: Extract<Screen, { kind: "error" }>,
) {
  const server = current.servers.find((s) => s.id === screen.serverId);
  const retry = h(
    "button",
    {
      type: "button",
      class: "button primary",
      on: { click: () => api.retry(screen.serverId) },
    },
    "Try again",
  );
  queueMicrotask(() => retry.focus());
  // While the server is being tried again (automatically or on request).
  const update = (state: ShellState) => {
    const loading =
      state.servers.find((s) => s.id === screen.serverId)?.loading ?? false;
    retry.disabled = loading;
    retry.textContent = loading ? "Connecting…" : "Try again";
  };
  update(current);
  const element = h(
    "main",
    { class: "screen centered", id: "main", tabIndex: -1 },
    h(
      "section",
      { class: "card", "aria-labelledby": "error-title" },
      h("div", { class: "brand warning" }, icon(icons.alert, 28)),
      h(
        "h1",
        { id: "error-title" },
        `${server?.name ?? "This server"} is not available`,
      ),
      h("p", { class: "lead" }, screen.message),
      h("p", { class: "hint" }, `${screen.next} Retrying in the background.`),
      screen.detail
        ? h("p", { class: "hint detail" }, `Details: ${screen.detail}`)
        : null,
      h(
        "div",
        { class: "form-actions" },
        h(
          "button",
          {
            type: "button",
            class: "button",
            on: { click: () => api.showScreen("servers") },
          },
          "Servers…",
        ),
        retry,
      ),
    ),
  );
  return { element, update };
}

// Under the server's own view, which covers it once the page has loaded: the
// shell page still names what it shows (one level-one heading, like every
// screen), and says it is opening only while it is.
function serverScreen(current: ShellState) {
  const server = current.servers.find((s) => s.id === current.activeId);
  const status = h("p", { class: "lead" });
  const update = (state: ShellState) => {
    const loading =
      state.servers.find((s) => s.id === state.activeId)?.loading ?? false;
    status.textContent = loading ? "Opening…" : "";
  };
  update(current);
  const element = h(
    "main",
    { class: "screen centered muted", id: "main", tabIndex: -1 },
    h(
      "div",
      { class: "opening" },
      h("h1", { class: "opening-title" }, server?.name ?? "Lictory"),
      status,
    ),
  );
  return { element, update };
}

function renderScreen(current: ShellState) {
  const screen = current.screen;
  // Servers and settings update in place; the others are rebuilt when they change.
  const key =
    screen.kind === "error"
      ? `error:${screen.serverId}:${screen.message}`
      : screen.kind === "server"
        ? `server:${current.activeId}`
        : screen.kind;
  if (key === screenKey && screenUpdate) {
    screenUpdate(current);
    return null;
  }
  screenKey = key;
  screenUpdate = null;
  switch (screen.kind) {
    case "welcome":
      return welcomeScreen(current, true);
    case "add-server":
      return welcomeScreen(current, false);
    case "error": {
      const view = errorScreen(current, screen);
      screenUpdate = view.update;
      return view.element;
    }
    case "servers": {
      const view = renderServers(current, api);
      screenUpdate = view.update;
      return view.element;
    }
    case "settings": {
      const view = renderSettings(current, api);
      screenUpdate = view.update;
      return view.element;
    }
    case "server": {
      const view = serverScreen(current);
      screenUpdate = view.update;
      return view.element;
    }
  }
}

function render(next: ShellState) {
  state = next;
  document.documentElement.dataset.platform = next.platform;
  let layout = root.querySelector<HTMLElement>(".layout");
  if (!layout) {
    layout = h("div", { class: "layout" });
    root.replaceChildren(layout);
  }
  const screen = renderScreen(next);
  const content =
    layout.querySelector<HTMLElement>(".content") ??
    h("div", { class: "content" });
  if (screen) content.replaceChildren(screen);
  // The top bar is rebuilt; keyboard focus on one of its buttons stays.
  const focused = document.activeElement
    ?.closest("[data-key]")
    ?.getAttribute("data-key");
  layout.replaceChildren(topBar(next), content);
  if (!announcer.isConnected) root.append(announcer);
  announce(next);
  if (focused)
    layout
      .querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)
      ?.focus();
}

void api.state().then(render);
api.onChange(render);

// Escape leaves a local screen for the current server.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state && isLocal(state) && state.servers.length)
    api.showScreen("server");
});
