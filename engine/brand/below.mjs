// The client's own packages take a server to be at the root of its origin. A workspace is below
// /_workspace/<session>. They are linked into the build and not copied, so they change on the way in.
const changes = {
  "packages/client-runtime/src/environment/endpoint.ts": [
    [
      "url.pathname = pathname;",
      'url.pathname = url.pathname.replace(/\\/$/, "") + pathname;',
    ],
  ],
  "packages/client-runtime/src/rpc/http.ts": [
    [
      'url.pathname = "/";',
      'url.pathname = url.pathname.replace(/\\/?$/, "/");',
    ],
  ],
  "packages/client-runtime/src/state/assetUrlMinter.ts": [
    [
      "new URL(relativeUrl, httpBaseUrl)",
      'new URL(relativeUrl.replace(/^\\//, "./"), httpBaseUrl)',
    ],
  ],
};
const missing = new Set(Object.keys(changes));
export default {
  name: "lictory-below",
  enforce: "pre",
  transform(code, id) {
    const file = Object.keys(changes).find((name) =>
      id.split("?")[0].endsWith("/" + name),
    );
    if (!file) return;
    missing.delete(file);
    return changes[file].reduce((text, [find, replace]) => {
      if (text.split(find).length !== 2)
        throw new Error(
          `${file}: expected one match for ${find}. Update the Lictory overlay.`,
        );
      return text.replace(find, () => replace);
    }, code);
  },
  buildEnd(error) {
    if (!error && missing.size)
      throw new Error(
        `${[...missing].join(", ")} left the client. Update the Lictory overlay.`,
      );
  },
};
