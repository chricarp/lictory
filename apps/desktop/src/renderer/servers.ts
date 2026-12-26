import { h, icon, icons } from "./dom";
import type { ShellApi, ShellServer, ShellState } from "../shared/ipc";

// The servers screen: every server the person added, opened with a click, and
// adding another. Its rows are rebuilt in place, so focus stays on the row.

function row(server: ShellServer, state: ShellState, api: ShellApi) {
  const active = server.id === state.activeId;
  const unread = server.unread > 99 ? "99+" : String(server.unread);
  const shortcut = server.shortcut
    ? `${state.platform === "darwin" ? "⌘" : "Ctrl+"}${server.shortcut}`
    : null;
  const menu = (event: Event) => {
    event.preventDefault();
    api.serverMenu(server.id);
  };
  return h(
    "li",
    { class: "server-row", on: { contextmenu: menu } },
    h(
      "button",
      {
        type: "button",
        class: "server-open",
        "data-key": `server:${server.id}`,
        "aria-current": active ? "true" : undefined,
        on: { click: () => api.selectServer(server.id) },
      },
      h(
        "span",
        { class: "server-text" },
        h("span", { class: "server-name" }, server.name),
        server.name === server.host
          ? null
          : h("span", { class: "server-host" }, server.host),
      ),
      " ",
      server.unread
        ? h(
            "span",
            { class: "count" },
            unread,
            h("span", { class: "sr-only" }, " unread"),
          )
        : null,
      active
        ? h("span", { class: "server-note" }, "Open now")
        : shortcut && state.servers.length > 1
          ? h("span", { class: "server-note" }, shortcut)
          : null,
    ),
    h(
      "button",
      {
        type: "button",
        class: "icon-button",
        "data-key": `more:${server.id}`,
        title: "More",
        "aria-label": `More for ${server.name}`,
        "aria-haspopup": "menu",
        on: { click: menu },
      },
      icon(icons.more, 18),
    ),
  );
}

export function renderServers(initial: ShellState, api: ShellApi) {
  const list = h("ul", { class: "server-list" });
  const element = h(
    "main",
    { class: "screen centered", id: "main", tabIndex: -1 },
    h(
      "section",
      { class: "card", "aria-labelledby": "servers-title" },
      h("h1", { id: "servers-title" }, "Servers"),
      h("p", { class: "lead" }, "Each server keeps its own sign-in."),
      list,
      h(
        "div",
        { class: "form-actions start" },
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
    ),
  );

  function update(state: ShellState) {
    const focused = list.contains(document.activeElement)
      ? document.activeElement?.getAttribute("data-key")
      : null;
    list.replaceChildren(...state.servers.map((s) => row(s, state, api)));
    if (focused)
      list
        .querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)
        ?.focus();
  }

  update(initial);
  queueMicrotask(() => element.focus());
  return { element, update };
}
