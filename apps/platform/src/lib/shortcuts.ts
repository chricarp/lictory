import type { OrganizationParts, Part } from "@lictory/core/contracts/parts";
import { paths } from "@lictory/core/lib/paths";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { tr, trc, msg, type Message } from "@lictory/core/i18n/text";

// Shortcuts named beside their controls, as this platform writes them.
const onMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);
export const sendKeys = onMac ? "⌘↵" : "Ctrl+↵";
export const newChatKeys = onMac ? "⌘⇧O" : "Ctrl+Shift+O";

export type ShortcutScope = "global" | "navigation" | "list";

export type ShellShortcutAction =
  | { type: "toggle-palette" }
  | { type: "open-palette" }
  | { type: "new-task" }
  | { type: "create-item" }
  | { type: "toggle-sidebar" }
  | { type: "toggle-shortcuts" }
  | { type: "navigate"; href: (orgSlug: string) => string };

export type Shortcut = {
  id: string;
  // Modifier combos start with "Mod" (e.g. ["Mod", "k"]); sequences list each
  // key in order (e.g. ["g", "h"]).
  keys: readonly string[];
  // Always-on alternative unaffected by the single-key preference (WCAG 2.1.4).
  fallbackKeys?: readonly string[];
  label: Message;
  scope: ShortcutScope;
  singleKey: boolean;
  // Exists only where the organization uses this part of Lictory.
  part?: Part;
  action?: ShellShortcutAction;
};

export const shortcutScopes: readonly { id: ShortcutScope; label: Message }[] =
  [
    { id: "global", label: msg("Workspace") },
    { id: "navigation", label: msg("Navigation") },
    { id: "list", label: msg("Work item list") },
  ];

// Single source of truth for workspace shortcuts; read by the shell keydown
// handler and the shortcuts reference dialog.
export const shortcuts: readonly Shortcut[] = [
  {
    id: "command-palette",
    keys: ["Mod", "k"],
    label: msg("Command palette"),
    scope: "global",
    singleKey: false,
    action: { type: "toggle-palette" },
  },
  {
    id: "search",
    keys: ["/"],
    label: msg("Search"),
    scope: "global",
    singleKey: true,
    action: { type: "open-palette" },
  },
  {
    id: "toggle-litto",
    keys: ["Mod", "j"],
    label: msg("Toggle Litto"),
    scope: "global",
    singleKey: false,
    part: "work",
  },
  {
    id: "new-task",
    keys: ["n"],
    label: msg("New task"),
    scope: "global",
    singleKey: true,
    part: "factory",
    action: { type: "new-task" },
  },
  {
    id: "create-item",
    keys: ["c"],
    label: msg("Create work item"),
    scope: "global",
    singleKey: true,
    part: "work",
    action: { type: "create-item" },
  },
  {
    id: "toggle-sidebar",
    keys: ["["],
    label: msg("Toggle sidebar"),
    scope: "global",
    singleKey: true,
    action: { type: "toggle-sidebar" },
  },
  {
    id: "shortcuts",
    keys: ["?"],
    label: msg("Keyboard shortcuts"),
    scope: "global",
    singleKey: true,
    action: { type: "toggle-shortcuts" },
  },
  {
    id: "go-home",
    keys: ["g", "h"],
    label: msg("Go to Home"),
    scope: "navigation",
    singleKey: true,
    action: { type: "navigate", href: paths.org },
  },
  {
    id: "go-inbox",
    keys: ["g", "i"],
    label: msg("Go to Inbox"),
    scope: "navigation",
    singleKey: true,
    action: { type: "navigate", href: paths.inbox },
  },
  {
    id: "go-channels",
    keys: ["g", "c"],
    label: msg("Go to Channels"),
    scope: "navigation",
    singleKey: true,
    part: "work",
    action: { type: "navigate", href: paths.channels },
  },
  {
    id: "go-agents",
    keys: ["g", "f"],
    label: msg("Go to Agents"),
    scope: "navigation",
    singleKey: true,
    part: "factory",
    action: { type: "navigate", href: factoryPaths.agents },
  },
  {
    id: "go-code",
    keys: ["g", "d"],
    label: msg("Go to Changes"),
    scope: "navigation",
    singleKey: true,
    part: "factory",
    action: { type: "navigate", href: paths.code },
  },
  {
    id: "go-spaces",
    keys: ["g", "s"],
    label: msg("Go to Spaces"),
    scope: "navigation",
    singleKey: true,
    part: "work",
    action: { type: "navigate", href: paths.spaces },
  },
  {
    id: "list-next",
    keys: ["j"],
    fallbackKeys: ["ArrowDown"],
    label: msg("Next item"),
    scope: "list",
    singleKey: true,
  },
  {
    id: "list-previous",
    keys: ["k"],
    fallbackKeys: ["ArrowUp"],
    label: msg("Previous item"),
    scope: "list",
    singleKey: true,
  },
  {
    id: "list-open",
    keys: ["o"],
    fallbackKeys: ["Enter"],
    label: msg("Open item"),
    scope: "list",
    singleKey: true,
  },
  {
    id: "list-select",
    keys: ["x"],
    label: msg("Select item"),
    scope: "list",
    singleKey: true,
  },
  {
    id: "list-clear-selection",
    keys: ["Escape"],
    label: msg("Clear selection"),
    scope: "list",
    singleKey: false,
  },
  {
    id: "list-item-menu",
    keys: ["Shift+F10"],
    fallbackKeys: ["ContextMenu"],
    label: msg("Item actions"),
    scope: "list",
    singleKey: false,
  },
];

// The list's "Item actions" keys: Shift+F10 or the context menu key.
export function isItemMenuKey(event: Pick<KeyboardEvent, "key" | "shiftKey">) {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

export const CHORD_TIMEOUT_MS = 1200;

export type ShortcutPrefix = {
  key: string;
  at: number;
};

export type DisplayedShortcut = {
  id: string;
  label: Message;
  scope: ShortcutScope;
  bindings: readonly (readonly string[])[];
};

const usedIn = (parts: OrganizationParts) => (shortcut: Shortcut) =>
  !shortcut.part || parts[shortcut.part];

export function visibleShortcuts(
  singleKey: boolean,
  parts: OrganizationParts,
): DisplayedShortcut[] {
  const result: DisplayedShortcut[] = [];
  for (const shortcut of shortcuts.filter(usedIn(parts))) {
    const bindings: (readonly string[])[] = [];
    if (!shortcut.singleKey || singleKey) bindings.push(shortcut.keys);
    if (shortcut.fallbackKeys) bindings.push(shortcut.fallbackKeys);
    if (bindings.length > 0) {
      result.push({
        id: shortcut.id,
        label: shortcut.label,
        scope: shortcut.scope,
        bindings,
      });
    }
  }
  return result;
}

type ElementLike = {
  tagName?: string;
  isContentEditable?: boolean;
  parentElement?: ElementLike | null;
  closest?: (selector: string) => unknown;
  contains?: (other: unknown) => boolean;
};

function asElement(target: EventTarget | null): ElementLike | null {
  if (!target || typeof target !== "object") return null;
  const candidate = target as ElementLike;
  if (typeof candidate.closest === "function") return candidate;
  if (
    candidate.parentElement &&
    typeof candidate.parentElement.closest === "function"
  )
    return candidate.parentElement;
  return null;
}

// Single-key shortcuts must not intercept typing or typeahead inside menus,
// listboxes and comboboxes.
const BLOCKED_TARGET_SELECTOR = [
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="listbox"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="spinbutton"]',
].join(", ");

export function isShellShortcutBlocked(target: EventTarget | null): boolean {
  const el = asElement(target);
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest?.(BLOCKED_TARGET_SELECTOR));
}

export type KeyEventLike = Pick<
  KeyboardEvent,
  | "key"
  | "metaKey"
  | "ctrlKey"
  | "altKey"
  | "shiftKey"
  | "isComposing"
  | "defaultPrevented"
  | "target"
>;

export type ShellShortcutMatch =
  | { kind: "action"; action: ShellShortcutAction; clearPrefix: boolean }
  | { kind: "prefix"; key: string }
  | { kind: "none"; clearPrefix: boolean };

const shellShortcuts = shortcuts.filter(
  (s): s is Shortcut & { action: ShellShortcutAction } =>
    s.action !== undefined,
);
const modShellShortcuts = shellShortcuts.filter(
  (s) => s.keys.length === 2 && s.keys[0] === "Mod",
);
const chordShellShortcuts = shellShortcuts.filter(
  (s) => s.keys.length === 2 && s.keys[0] !== "Mod",
);
const singleShellShortcuts = shellShortcuts.filter((s) => s.keys.length === 1);
const chordPrefixes = new Set(chordShellShortcuts.map((s) => s.keys[0]!));
const helpShortcut = singleShellShortcuts.find(
  (s) => s.action.type === "toggle-shortcuts",
);

export function matchShellShortcut(
  event: KeyEventLike,
  state: {
    singleKey: boolean;
    parts: OrganizationParts;
    prefix: ShortcutPrefix | null;
    now: number;
    hasOpenDialog: boolean;
    shortcutsOpen: boolean;
  },
): ShellShortcutMatch {
  if (event.isComposing) return { kind: "none", clearPrefix: false };
  const used = usedIn(state.parts);

  // Modifier shortcuts always work, even when single-key shortcuts are off.
  if ((event.metaKey || event.ctrlKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    for (const shortcut of modShellShortcuts) {
      if (shortcut.keys[1] === key) {
        return {
          kind: "action",
          action: shortcut.action,
          clearPrefix: true,
        };
      }
    }
    return { kind: "none", clearPrefix: false };
  }

  if (event.altKey) return { kind: "none", clearPrefix: false };
  if (!state.singleKey) return { kind: "none", clearPrefix: true };
  if (event.defaultPrevented) return { kind: "none", clearPrefix: true };
  if (isShellShortcutBlocked(event.target)) {
    return { kind: "none", clearPrefix: true };
  }

  // While a modal dialog is open, only `?` closes the shortcuts dialog itself.
  if (state.hasOpenDialog) {
    if (state.shortcutsOpen && helpShortcut?.keys[0] === event.key) {
      return {
        kind: "action",
        action: { type: "toggle-shortcuts" },
        clearPrefix: true,
      };
    }
    return { kind: "none", clearPrefix: true };
  }

  const activePrefix =
    state.prefix && state.now - state.prefix.at < CHORD_TIMEOUT_MS
      ? state.prefix.key
      : null;

  if (activePrefix) {
    const second = event.key.toLowerCase();
    const chord = chordShellShortcuts.find(
      (s) => used(s) && s.keys[0] === activePrefix && s.keys[1] === second,
    );
    if (chord) {
      return { kind: "action", action: chord.action, clearPrefix: true };
    }
  }

  if (!event.shiftKey && chordPrefixes.has(event.key)) {
    return { kind: "prefix", key: event.key };
  }

  const single = singleShellShortcuts.find(
    (s) => used(s) && s.keys[0] === event.key,
  );
  if (single) {
    return { kind: "action", action: single.action, clearPrefix: true };
  }

  return { kind: "none", clearPrefix: Boolean(state.prefix) };
}

export function isElementVisible(element: HTMLElement | null): boolean {
  if (!element?.isConnected) return false;
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ visibilityProperty: true });
  }
  return element.getClientRects().length > 0;
}

const ARROW_OWNING_SELECTOR = [
  "button",
  "select",
  '[role="button"]',
  '[role="tab"]',
  '[role^="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="menu"]',
].join(", ");

export function canListHandleKey(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "metaKey"
    | "ctrlKey"
    | "altKey"
    | "isComposing"
    | "defaultPrevented"
    | "target"
  >,
  list: HTMLElement | null,
  doc: Pick<Document, "body" | "documentElement" | "querySelector">,
  container?: HTMLElement | null,
): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (!isElementVisible(list)) return false;
  if (isShellShortcutBlocked(event.target)) return false;
  if (
    doc.querySelector('[role="dialog"], [role="alertdialog"], [data-popover]')
  )
    return false;

  const targetEl = asElement(event.target);
  const scope = container ?? list!;
  const inList = Boolean(targetEl && scope.contains(targetEl as Node));
  // After client navigation or clicking non-interactive page space, focus sits
  // on `#main` (which wraps the list) rather than `document.body`.
  const containsList = Boolean(targetEl?.contains?.(list!));
  const onBody =
    !targetEl ||
    targetEl === (doc.body as unknown) ||
    targetEl === (doc.documentElement as unknown);
  if (!inList && !containsList && !onBody) return false;

  if (
    (event.key === "ArrowDown" || event.key === "ArrowUp") &&
    targetEl?.closest?.(ARROW_OWNING_SELECTOR)
  ) {
    return false;
  }

  return true;
}

export function formatKeyLabel(
  key: string,
  mac: boolean,
): { text: string; spoken?: string } {
  switch (key) {
    case "Mod":
      return mac
        ? { text: "⌘", spoken: trc("key", "Command") }
        : { text: "Ctrl", spoken: tr("Control") };
    case "ArrowDown":
      return { text: "↓", spoken: tr("Down arrow") };
    case "ArrowUp":
      return { text: "↑", spoken: tr("Up arrow") };
    case "Enter":
      return { text: "↵", spoken: trc("key", "Enter") };
    case "Escape":
      return { text: "Esc", spoken: tr("Escape") };
    case "?":
      return { text: "?", spoken: tr("Question mark") };
    case "/":
      return { text: "/", spoken: trc("key", "Slash") };
    case "[":
      return { text: "[", spoken: tr("Left bracket") };
    case "Shift+F10":
      return mac
        ? { text: "⇧F10", spoken: "Shift F10" }
        : { text: "Shift F10" };
    case "ContextMenu":
      return { text: "Menu", spoken: tr("Menu key") };
    default:
      return { text: key.length === 1 ? key.toUpperCase() : key };
  }
}
