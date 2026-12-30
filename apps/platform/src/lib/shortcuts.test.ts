import assert from "node:assert/strict";
import { test } from "node:test";
import { allParts } from "@lictory/core/contracts/parts";
import { tr } from "@lictory/core/i18n/text";
import {
  CHORD_TIMEOUT_MS,
  canListHandleKey,
  formatKeyLabel,
  isShellShortcutBlocked,
  matchShellShortcut,
  shortcuts,
  visibleShortcuts,
  type ShortcutPrefix,
} from "@lictory/platform/lib/shortcuts";

type FakeElement = {
  tagName: string;
  isContentEditable?: boolean;
  isConnected?: boolean;
  parentElement?: FakeElement | null;
  roles?: string[];
  contains?: (other: unknown) => boolean;
  checkVisibility?: (options?: { visibilityProperty?: boolean }) => boolean;
  getClientRects?: () => { length: number };
  closest: (selector: string) => FakeElement | null;
  // EventTarget's members, so a fake element is an event target as it is.
  addEventListener: () => void;
  removeEventListener: () => void;
  dispatchEvent: () => boolean;
};

// The fake as the list or container `canListHandleKey` takes: it has only the
// members the function reads.
function dom(el: FakeElement): HTMLElement {
  return el as unknown as HTMLElement;
}

function matchesSelector(el: FakeElement, selector: string): boolean {
  const parts = selector.split(",").map((s) => s.trim());
  return parts.some((part) => {
    if (part === "button") return el.tagName === "BUTTON";
    if (part === "select") return el.tagName === "SELECT";
    if (part === '[contenteditable="true"]' || part === '[contenteditable=""]')
      return Boolean(el.isContentEditable);
    const exactRole = /^\[role="([^"]+)"\]$/.exec(part);
    if (exactRole) return Boolean(el.roles?.includes(exactRole[1]!));
    const prefixRole = /^\[role\^="([^"]+)"\]$/.exec(part);
    if (prefixRole)
      return Boolean(el.roles?.some((r) => r.startsWith(prefixRole[1]!)));
    return false;
  });
}

function makeElement(
  tagName: string,
  options: {
    roles?: string[];
    isContentEditable?: boolean;
    parent?: FakeElement | null;
    visible?: boolean;
    isConnected?: boolean;
    children?: FakeElement[];
  } = {},
): FakeElement {
  const el: FakeElement = {
    tagName: tagName.toUpperCase(),
    isContentEditable: options.isContentEditable ?? false,
    isConnected: options.isConnected ?? true,
    parentElement: options.parent ?? null,
    roles: options.roles,
    checkVisibility: () => options.visible ?? true,
    getClientRects: () => ({ length: options.visible === false ? 0 : 1 }),
    contains: (other) => {
      if (other === el) return true;
      let cur = other as FakeElement | null | undefined;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
    closest: (selector: string) => {
      let cur: FakeElement | null | undefined = el;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
  };
  return el;
}

function keyEvent(
  key: string,
  overrides: {
    metaKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    isComposing?: boolean;
    defaultPrevented?: boolean;
    target?: EventTarget | null;
  } = {},
) {
  return {
    key,
    metaKey: overrides.metaKey ?? false,
    ctrlKey: overrides.ctrlKey ?? false,
    altKey: overrides.altKey ?? false,
    shiftKey: overrides.shiftKey ?? false,
    isComposing: overrides.isComposing ?? false,
    defaultPrevented: overrides.defaultPrevented ?? false,
    target: overrides.target ?? null,
  };
}

void test("shortcuts declare every shell, navigation and list binding in one place", () => {
  const ids = new Set(shortcuts.map((s) => s.id));
  for (const required of [
    "command-palette",
    "search",
    "toggle-litto",
    "new-task",
    "create-item",
    "toggle-sidebar",
    "shortcuts",
    "go-home",
    "go-inbox",
    "go-channels",
    "go-agents",
    "go-code",
    "go-spaces",
    "list-next",
    "list-previous",
    "list-open",
    "list-select",
    "list-clear-selection",
    "list-item-menu",
  ]) {
    assert.ok(ids.has(required), `missing shortcut ${required}`);
  }
  assert.equal(ids.size, shortcuts.length);
  for (const s of shortcuts) {
    assert.ok(s.keys.length > 0);
    assert.ok(tr(s.label).length > 0);
    assert.equal(typeof s.singleKey, "boolean");
  }
});

void test("visibleShortcuts respects WCAG 2.1.4 single-key preference", () => {
  const all = visibleShortcuts(true, allParts);
  assert.ok(all.some((s) => s.id === "shortcuts"));
  assert.ok(all.some((s) => s.id === "create-item"));
  assert.ok(all.some((s) => s.id === "go-home"));
  const nextAll = all.find((s) => s.id === "list-next");
  assert.deepEqual(nextAll?.bindings, [["j"], ["ArrowDown"]]);

  const modOnly = visibleShortcuts(false, allParts);
  assert.ok(modOnly.some((s) => s.id === "command-palette"));
  assert.ok(modOnly.some((s) => s.id === "toggle-litto"));
  assert.ok(!modOnly.some((s) => s.id === "shortcuts"));
  assert.ok(!modOnly.some((s) => s.id === "create-item"));
  assert.ok(!modOnly.some((s) => s.id === "go-home"));
  const nextModOnly = modOnly.find((s) => s.id === "list-next");
  assert.deepEqual(nextModOnly?.bindings, [["ArrowDown"]]);
  assert.ok(!modOnly.some((s) => s.id === "list-select"));
  assert.deepEqual(
    modOnly.find((s) => s.id === "list-clear-selection")?.bindings,
    [["Escape"]],
  );
  // The item menu's keys are not single keys: always listed.
  assert.deepEqual(modOnly.find((s) => s.id === "list-item-menu")?.bindings, [
    ["Shift+F10"],
    ["ContextMenu"],
  ]);
});

void test("matchShellShortcut handles Mod+K, ?, C, /, [, and G chords", () => {
  const base = {
    singleKey: true,
    parts: allParts,
    prefix: null as ShortcutPrefix | null,
    now: 1000,
    hasOpenDialog: false,
    shortcutsOpen: false,
  };

  // Mod+K works even when single-key shortcuts are off and inside an input.
  const input = makeElement("input");
  assert.deepEqual(
    matchShellShortcut(keyEvent("k", { metaKey: true, target: input }), {
      ...base,
      singleKey: false,
    }),
    { kind: "action", action: { type: "toggle-palette" }, clearPrefix: true },
  );
  assert.deepEqual(
    matchShellShortcut(keyEvent("K", { ctrlKey: true, target: input }), {
      ...base,
      singleKey: false,
    }),
    { kind: "action", action: { type: "toggle-palette" }, clearPrefix: true },
  );

  // ? opens shortcuts only when single-key shortcuts are enabled (Shift+? on US keyboards).
  assert.deepEqual(
    matchShellShortcut(keyEvent("?", { shiftKey: true }), base),
    { kind: "action", action: { type: "toggle-shortcuts" }, clearPrefix: true },
  );
  assert.deepEqual(
    matchShellShortcut(keyEvent("?", { shiftKey: true }), {
      ...base,
      singleKey: false,
    }),
    { kind: "none", clearPrefix: true },
  );

  // ? toggles the shortcuts dialog closed, but does not open over other dialogs.
  assert.deepEqual(
    matchShellShortcut(keyEvent("?", { shiftKey: true }), {
      ...base,
      hasOpenDialog: true,
      shortcutsOpen: true,
    }),
    { kind: "action", action: { type: "toggle-shortcuts" }, clearPrefix: true },
  );
  assert.deepEqual(
    matchShellShortcut(keyEvent("?", { shiftKey: true }), {
      ...base,
      hasOpenDialog: true,
      shortcutsOpen: false,
    }),
    { kind: "none", clearPrefix: true },
  );

  // Single keys: c, /, [
  assert.deepEqual(matchShellShortcut(keyEvent("c"), base), {
    kind: "action",
    action: { type: "create-item" },
    clearPrefix: true,
  });
  assert.deepEqual(matchShellShortcut(keyEvent("/"), base), {
    kind: "action",
    action: { type: "open-palette" },
    clearPrefix: true,
  });
  assert.deepEqual(matchShellShortcut(keyEvent("["), base), {
    kind: "action",
    action: { type: "toggle-sidebar" },
    clearPrefix: true,
  });

  // G chord sequence and timeout.
  assert.deepEqual(matchShellShortcut(keyEvent("g"), base), {
    kind: "prefix",
    key: "g",
  });
  const goInbox = matchShellShortcut(keyEvent("i"), {
    ...base,
    prefix: { key: "g", at: 1000 },
    now: 1500,
  });
  assert.equal(goInbox.kind, "action");
  assert.equal(goInbox.action.type, "navigate");
  assert.equal(goInbox.action.href("acme"), "/acme/inbox");

  // Expired G chord falls through to normal single-key shortcut.
  assert.deepEqual(
    matchShellShortcut(keyEvent("c"), {
      ...base,
      prefix: { key: "g", at: 1000 },
      now: 1000 + CHORD_TIMEOUT_MS,
    }),
    { kind: "action", action: { type: "create-item" }, clearPrefix: true },
  );
});

void test("the shortcuts of a part that is off do not exist", () => {
  const factory = { work: false, factory: true };
  const ids = (parts: typeof factory) =>
    new Set(visibleShortcuts(true, parts).map((s) => s.id));
  assert.ok(ids(factory).has("new-task"));
  for (const id of ["create-item", "go-spaces", "go-channels", "toggle-litto"])
    assert.ok(!ids(factory).has(id), id);
  const work = { work: true, factory: false };
  for (const id of ["new-task", "go-agents", "go-code"])
    assert.ok(!ids(work).has(id), id);

  const state = {
    singleKey: true,
    prefix: null,
    now: 1000,
    hasOpenDialog: false,
    shortcutsOpen: false,
  };
  assert.equal(
    matchShellShortcut(keyEvent("c"), { ...state, parts: factory }).kind,
    "none",
  );
  assert.equal(
    matchShellShortcut(keyEvent("n"), { ...state, parts: work }).kind,
    "none",
  );
  assert.equal(
    matchShellShortcut(keyEvent("f"), {
      ...state,
      parts: work,
      prefix: { key: "g", at: 900 },
    }).kind,
    "none",
  );
});

void test("shell single-key shortcuts skip text fields, menus, listboxes and comboboxes", () => {
  const menu = makeElement("div", { roles: ["menu"] });
  const menuItem = makeElement("div", { roles: ["menuitem"], parent: menu });
  const listbox = makeElement("div", { roles: ["listbox"] });
  const option = makeElement("div", { roles: ["option"], parent: listbox });
  const combobox = makeElement("button", { roles: ["combobox"] });
  const editable = makeElement("div", { isContentEditable: true });
  const editableChild = makeElement("span", { parent: editable });
  const plainButton = makeElement("button");

  assert.equal(isShellShortcutBlocked(makeElement("input")), true);
  assert.equal(isShellShortcutBlocked(makeElement("textarea")), true);
  assert.equal(isShellShortcutBlocked(makeElement("select")), true);
  assert.equal(isShellShortcutBlocked(editableChild), true);
  assert.equal(isShellShortcutBlocked(menuItem), true);
  assert.equal(isShellShortcutBlocked(option), true);
  assert.equal(isShellShortcutBlocked(combobox), true);
  assert.equal(isShellShortcutBlocked(plainButton), false);

  // Typing 'c' in an open menu must not trigger create-item.
  assert.deepEqual(
    matchShellShortcut(keyEvent("c", { target: menuItem }), {
      singleKey: true,
      parts: allParts,
      prefix: null,
      now: 1000,
      hasOpenDialog: false,
      shortcutsOpen: false,
    }),
    { kind: "none", clearPrefix: true },
  );
});

void test("canListHandleKey requires visible list, body/list focus, and yields arrows to interactive controls", () => {
  const body = makeElement("body");
  const html = makeElement("html");
  const main = makeElement("main", { parent: body });
  const container = makeElement("div", { parent: main });
  const toolbarButton = makeElement("button", { parent: container });
  const visibleList = makeElement("ul", { visible: true, parent: container });
  const hiddenList = makeElement("ul", { visible: false, parent: main });
  const rowLink = makeElement("a", { parent: visibleList });
  const rowButton = makeElement("button", { parent: visibleList });
  const outsideTab = makeElement("button", { roles: ["tab"], parent: main });
  const outsideRadio = makeElement("div", { roles: ["radio"], parent: main });
  const outsideMenuItem = makeElement("div", {
    roles: ["menuitem"],
    parent: body,
  });
  const outsideOption = makeElement("div", { roles: ["option"], parent: body });

  const makeDoc = (hasOverlay = false) => ({
    body: dom(body),
    documentElement: dom(html),
    querySelector: () => (hasOverlay ? ({} as Element) : null),
  });

  // Hidden list (e.g. split-view below 65rem) never handles keys.
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", { target: body }),
      dom(hiddenList),
      makeDoc(),
    ),
    false,
  );
  assert.equal(
    canListHandleKey(
      keyEvent("j", { target: body }),
      dom(hiddenList),
      makeDoc(),
    ),
    false,
  );

  // Visible list handles ArrowDown and j when focus is on body, #main, or a row link.
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", { target: body }),
      dom(visibleList),
      makeDoc(),
      dom(container),
    ),
    true,
  );
  assert.equal(
    canListHandleKey(
      keyEvent("j", { target: main }),
      dom(visibleList),
      makeDoc(),
      dom(container),
    ),
    true,
  );
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", { target: main }),
      dom(visibleList),
      makeDoc(),
      dom(container),
    ),
    true,
  );
  // A hidden list still ignores keys even when focus sits on #main.
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", { target: main }),
      dom(hiddenList),
      makeDoc(),
    ),
    false,
  );
  // Inside the list's own toolbar, j moves the cursor while arrows stay with the button.
  assert.equal(
    canListHandleKey(
      keyEvent("j", { target: toolbarButton }),
      dom(visibleList),
      makeDoc(),
      dom(container),
    ),
    true,
  );
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", {
        target: toolbarButton,
      }),
      dom(visibleList),
      makeDoc(),
      dom(container),
    ),
    false,
  );
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", { target: rowLink }),
      dom(visibleList),
      makeDoc(),
    ),
    true,
  );
  assert.equal(
    canListHandleKey(
      keyEvent("j", { target: rowLink }),
      dom(visibleList),
      makeDoc(),
    ),
    true,
  );

  // Arrows on a button inside the list are left to the button.
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", { target: rowButton }),
      dom(visibleList),
      makeDoc(),
    ),
    false,
  );
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowUp", { target: rowButton }),
      dom(visibleList),
      makeDoc(),
    ),
    false,
  );

  // Focus outside the list (tabs, radios, menu items, options) is left alone.
  for (const control of [
    outsideTab,
    outsideRadio,
    outsideMenuItem,
    outsideOption,
  ]) {
    assert.equal(
      canListHandleKey(
        keyEvent("ArrowDown", { target: control }),
        dom(visibleList),
        makeDoc(),
      ),
      false,
    );
    assert.equal(
      canListHandleKey(
        keyEvent("j", { target: control }),
        dom(visibleList),
        makeDoc(),
      ),
      false,
    );
  }

  // Open dialog or popover blocks list keys.
  assert.equal(
    canListHandleKey(
      keyEvent("ArrowDown", { target: body }),
      dom(visibleList),
      makeDoc(true),
    ),
    false,
  );
});

void test("formatKeyLabel formats modifier and special keys for Mac and non-Mac", () => {
  assert.deepEqual(formatKeyLabel("Mod", true), {
    text: "⌘",
    spoken: "Command",
  });
  assert.deepEqual(formatKeyLabel("Mod", false), {
    text: "Ctrl",
    spoken: "Control",
  });
  assert.deepEqual(formatKeyLabel("ArrowDown", true), {
    text: "↓",
    spoken: "Down arrow",
  });
  assert.deepEqual(formatKeyLabel("ArrowUp", false), {
    text: "↑",
    spoken: "Up arrow",
  });
  assert.deepEqual(formatKeyLabel("Enter", true), {
    text: "↵",
    spoken: "Enter",
  });
  assert.deepEqual(formatKeyLabel("Escape", false), {
    text: "Esc",
    spoken: "Escape",
  });
  assert.deepEqual(formatKeyLabel("c", true), { text: "C" });
  assert.deepEqual(formatKeyLabel("?", false), {
    text: "?",
    spoken: "Question mark",
  });
  assert.deepEqual(formatKeyLabel("/", true), { text: "/", spoken: "Slash" });
  assert.deepEqual(formatKeyLabel("[", true), {
    text: "[",
    spoken: "Left bracket",
  });
});
