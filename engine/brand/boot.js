// Runs first in the page, before anything reads storage. Lictory's own pages, and the workspaces of
// other sessions, share this origin: what the client keeps stays in this tab, under the session's name,
// and light or dark follows Lictory.
(() => {
  const session = /^\/_workspace\/([^/]+)/.exec(location.pathname)?.[1];
  if (!session) return;
  const MODE = "t3code:theme-appearance-mode";
  const LICTORY_MODE = "lictory-appearance";
  const shared = window.localStorage;
  const tab = window.sessionStorage;
  const mode = (value) =>
    value === "light" || value === "dark" ? value : "system";
  const keep = (name) => {
    const prefix = `lictory:workspace:${session}:${name}:`;
    const keys = () => {
      const all = [];
      for (let i = 0; i < tab.length; i++) {
        const key = tab.key(i);
        if (key.startsWith(prefix)) all.push(key.slice(prefix.length));
      }
      return all;
    };
    return {
      get length() {
        return keys().length;
      },
      key: (index) => keys()[index] ?? null,
      getItem: (key) =>
        key === MODE
          ? mode(shared.getItem(LICTORY_MODE))
          : tab.getItem(prefix + key),
      setItem: (key, value) => {
        if (key !== MODE) tab.setItem(prefix + key, value);
      },
      removeItem: (key) => tab.removeItem(prefix + key),
      clear: () => {
        for (const key of keys()) tab.removeItem(prefix + key);
      },
    };
  };
  const define = (name, value) =>
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable: true,
      value,
    });
  define("localStorage", keep("local"));
  define("sessionStorage", keep("tab"));
  define("indexedDB", undefined);
  define(
    "BroadcastChannel",
    class extends BroadcastChannel {
      constructor(name) {
        super(`lictory:workspace:${session}:${name}`);
      }
    },
  );
  window.addEventListener("storage", (event) => {
    if (event.key === LICTORY_MODE)
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: MODE,
          newValue: mode(event.newValue),
        }),
      );
  });
})();
