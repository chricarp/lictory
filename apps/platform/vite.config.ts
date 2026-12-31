import { readFileSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { appearanceBootScript } from "../../packages/core/src/lib/appearance";
import { LOCALE_STORAGE_KEY, LOCALES } from "../../packages/core/src/i18n/text";
import {
  documentStyleAttribute,
  loadRecoveryScript,
} from "./src/lib/load-recovery";
import { earlySessionScript } from "./src/lib/early-session";
import {
  analyticsSettings,
  legalLinks,
  publicConfigTag,
} from "../../packages/core/src/lib/public-config";

// The package scripts load this file with `--configLoader runner`: it
// imports core sources without file extensions, as the rest of the
// repository does, which Vite's default loader accepts but warns about on
// every start (its future native loader would not).
const root = fileURLToPath(new URL("../..", import.meta.url));
const workspace = (path: string) => `${root}${path}`;

// Small files only the app host serves (icons and the web app manifest).
const staticFiles: Record<string, string> = {
  "/icon.svg": "image/svg+xml",
  "/apple-icon.png": "image/png",
  "/manifest.webmanifest": "application/manifest+json",
};
function appStatic(): Plugin {
  const file = (name: string) =>
    fileURLToPath(new URL(`./static${name}`, import.meta.url));
  return {
    name: "lictory-app-static",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const type = req.url ? staticFiles[req.url.split("?")[0]!] : undefined;
        if (!type) return next();
        res.setHeader("Content-Type", type);
        res.end(readFileSync(file(req.url!.split("?")[0]!)));
      });
    },
    generateBundle() {
      for (const name of Object.keys(staticFiles))
        this.emitFile({
          type: "asset",
          fileName: name.slice(1),
          source: readFileSync(file(name)),
        });
    },
  };
}

// The saved light/dark preference applies before the first paint, a page
// whose code fails to load recovers instead of staying blank, and the
// session check starts before the code has arrived (lib/early-session).
function appearanceBoot(): Plugin {
  return {
    name: "lictory-appearance-boot",
    transformIndexHtml(html) {
      return html
        .replace("/*appearance-boot*/", appearanceBootScript)
        .replace("/*load-recovery*/", loadRecoveryScript)
        .replace("/*early-session*/", earlySessionScript);
    },
  };
}

// The stylesheets the document links carry a mark: when one fails to load,
// lib/load-recovery reloads the page, as for its code, instead of leaving it
// half-styled. Lazy chunks' stylesheets fail through Vite's preload helper.
function markDocumentStyles(): Plugin {
  return {
    name: "lictory-document-styles",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        const marked = html.replaceAll(
          '<link rel="stylesheet"',
          `<link rel="stylesheet" ${documentStyleAttribute}`,
        );
        if (marked === html)
          throw new Error("The document links no stylesheet to mark.");
        return marked;
      },
    },
  };
}

const preloadLanguageScript = `(function(){var d=document.currentScript.dataset,c=JSON.parse(d.catalogs),l;try{l=localStorage.getItem(d.key)}catch(e){}if(l!=="en"&&!c[l])l=(navigator.languages||[navigator.language]).map(function(t){return t.split("-")[0]}).find(function(t){return t==="en"||c[t]});if(!c[l])return;document.documentElement.lang=l;var p=document.createElement("link");p.rel="modulepreload";p.crossOrigin="";p.href=c[l];document.head.appendChild(p)})()`;

// The document names its language, and a language's catalog loads beside the
// code: the first render waits for it (main.tsx). The choice is the one of
// lib/locale; a wrong guess here costs a wasted download, nothing else.
function preloadLanguage(): Plugin {
  return {
    name: "lictory-preload-language",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, context) {
        const chunks = Object.values(context.bundle ?? {});
        const catalogs = LOCALES.filter((locale) => locale !== "en").map(
          (locale) => {
            const chunk = chunks.find(
              (output) =>
                output.type === "chunk" &&
                output.moduleIds.some((id) =>
                  id.endsWith(`/i18n/${locale}/index.ts`),
                ),
            );
            if (!chunk) throw new Error(`No chunk for the ${locale} catalog.`);
            return [locale, `/${chunk.fileName}`];
          },
        );
        // The build's values are attributes, never part of the code.
        return [
          {
            tag: "script",
            attrs: {
              "data-key": LOCALE_STORAGE_KEY,
              "data-catalogs": JSON.stringify(Object.fromEntries(catalogs)),
            },
            children: preloadLanguageScript,
            injectTo: "head",
          },
        ];
      },
    },
  };
}

// Every page's text is set in Geist (fonts.css): the browser would request it
// only once the stylesheet is parsed and the first text laid out, then swap
// it in. Preloaded, it arrives beside the code. Geist Mono stays on demand.
function preloadFonts(): Plugin {
  return {
    name: "lictory-preload-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, context) {
        const files = Object.keys(context.bundle ?? {});
        return [
          /\/geist-latin-wght-normal-[^/]+\.woff2$/,
          /\/hanken-grotesk-latin-wght-[^/]+\.woff2$/,
        ].map((name) => {
          const font = files.find((file) => name.test(file));
          if (!font) throw new Error(`No font in the build matches ${name}.`);
          return {
            tag: "link",
            attrs: {
              rel: "preload",
              href: `/${font}`,
              as: "font",
              type: "font/woff2",
              crossorigin: "",
            },
            injectTo: "head" as const,
          };
        });
      },
    },
  };
}

// Every signed-in page renders inside the app and organization layouts, which
// load as route chunks (with Zero) once the entry has run. Outside the auth
// pages, index.html starts them at once, beside the entry; Vite's preload
// helper then finds the links and requests nothing twice. A path this list
// gets wrong costs a wasted or a later download, nothing else.
const authPaths =
  /^\/(?:sign-in|sign-up|forgot-password|reset-password|verify-email|auth-error|welcome)(?:\/|$)/;
function preloadAppShell(): Plugin {
  return {
    name: "lictory-preload-app-shell",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, context) {
        const chunks = Object.values(context.bundle ?? {}).filter(
          (output) => output.type === "chunk",
        );
        const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const closure = (names: string[], seen = new Set<string>()) => {
          for (const name of names) {
            if (seen.has(name)) continue;
            seen.add(name);
            closure(byName.get(name)?.imports ?? [], seen);
          }
          return seen;
        };
        const entry = chunks.find((chunk) => chunk.isEntry);
        const layouts = ["routes/app.tsx", "routes/organization.tsx"].map(
          (module) => {
            const chunk = chunks.find((candidate) =>
              candidate.moduleIds.some((id) => id.endsWith(`/src/${module}`)),
            );
            if (!chunk) throw new Error(`No chunk for ${module}.`);
            return chunk.fileName;
          },
        );
        // The entry's own imports are preloaded by Vite already.
        const initial = closure(entry ? [entry.fileName] : []);
        const files = [...closure(layouts)].filter(
          (name) => !initial.has(name),
        );
        // Escaped as wherever JSON goes into a script element: a file name
        // can then never close the element or end a line of the script.
        const hrefs = JSON.stringify(files.map((name) => `/${name}`))
          .replaceAll("<", "\\u003c")
          .replaceAll(">", "\\u003e")
          .replaceAll(" ", "\\u2028")
          .replaceAll(" ", "\\u2029");
        const script = `(function(){if(${authPaths}.test(location.pathname))return;${hrefs}.forEach(function(h){var l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=h;document.head.appendChild(l)})})()`;
        return [{ tag: "script", children: script, injectTo: "head" }];
      },
    },
  };
}

// Every signed-in page loads the app and organization layouts with their
// whole static import graph (Zero, the shell, the workspace providers). Left
// to the bundler, that graph splits into one chunk per set of pages that
// shares a module: about 140 files, most under a kilobyte (icons, small
// helpers), each a request and a module record before the first page can
// render. These groups keep it in a few files instead, by layer:
//   - libraries of the layouts (they change with dependency updates only:
//     never in a group with the app's own code, whose edits would rename
//     them);
//   - the layouts' own code that pages import too (page header, popups);
//   - code only the layouts use (sidebar, app shell, notifications), so an
//     edit there renames that file and not every page that imports the
//     shared one;
//   - what the sign-in pages share with the layouts (the auth client, form
//     parts; libraries apart again), so the sign-in page downloads none of
//     the rest.
// Membership follows the import graph, not the content, so names stay
// stable across releases that do not change imports. Icons come through
// lucide-react's index, which re-exports all of them: the graph follows the
// icons each module names instead.
type Layer =
  "auth-vendor" | "auth-shared" | "shell-vendor" | "shell" | "layout";
const iconIndex =
  /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]lucide-react\.mjs$/;
const iconImport = /import\s*\{([^}]*)\}\s*from\s*["']lucide-react["']/g;
function routeLayers() {
  const layers = new Map<string, Layer>();
  const iconsOf = new Map<string, string[]>();
  const plugin: Plugin = {
    name: "lictory-route-layers",
    apply: "build",
    buildStart() {
      layers.clear();
      iconsOf.clear();
    },
    transform: {
      order: "pre",
      filter: { code: "lucide-react" },
      handler(code, id) {
        const names = [...code.matchAll(iconImport)].flatMap((match) =>
          match[1]!
            .split(",")
            .map((part) =>
              part
                .trim()
                .split(/\s+as\s+/)[0]!
                .trim(),
            )
            .filter((name) => name && !name.startsWith("type ")),
        );
        if (names.length) iconsOf.set(id, names);
      },
    },
    buildEnd(error) {
      if (error) return;
      const ids = [...this.getModuleIds()];
      const find = (pattern: string | RegExp) => {
        const id = ids.find((candidate) =>
          typeof pattern === "string"
            ? candidate.endsWith(pattern)
            : pattern.test(candidate),
        );
        if (!id) throw new Error(`No module ${String(pattern)} in the build.`);
        return id;
      };
      const index = find(iconIndex);
      const iconModules = new Map<string, string>();
      for (const [, names, file] of readFileSync(index, "utf8").matchAll(
        /export \{([^}]*)\} from '\.\/(icons\/[^']+)'/g,
      ))
        for (const name of names!.split(",")) {
          const alias = name.trim().split(/\s+as\s+/)[1];
          if (alias) iconModules.set(alias, join(index, "..", file!));
        }
      const closure = (roots: string[]) => {
        const seen = new Set<string>();
        const stack = [...roots];
        while (stack.length) {
          const id = stack.pop()!;
          if (seen.has(id)) continue;
          seen.add(id);
          for (const imported of this.getModuleInfo(id)?.importedIds ?? [])
            if (imported !== index) stack.push(imported);
          for (const name of iconsOf.get(id) ?? []) {
            const icon = iconModules.get(name);
            if (icon) stack.push(icon);
          }
        }
        return seen;
      };
      const initial = closure([find("/apps/platform/src/main.tsx")]);
      const without = (set: Set<string>) =>
        new Set([...set].filter((id) => !initial.has(id)));
      const layouts = without(
        closure([
          find("/apps/platform/src/routes/app.tsx"),
          find("/apps/platform/src/routes/organization.tsx"),
        ]),
      );
      const auth = without(
        closure([find("/apps/platform/src/routes/auth.tsx")]),
      );
      for (const id of layouts) {
        if (/\.css(?:$|\?)/.test(id)) continue;
        const library = id.includes("/node_modules/");
        if (auth.has(id))
          layers.set(id, library ? "auth-vendor" : "auth-shared");
        else if (library) layers.set(id, "shell-vendor");
        else {
          const importers = this.getModuleInfo(id)?.importers ?? [];
          const shared = importers.some(
            (importer) => !layouts.has(importer) && !initial.has(importer),
          );
          layers.set(id, shared ? "shell" : "layout");
        }
      }
    },
  };
  return { plugin, layer: (id: string) => layers.get(id) };
}
const layers = routeLayers();

// The entry's own modules: the route table names every page's chunk.
const routeTable = /[\\/]apps[\\/]platform[\\/]src[\\/](?:main|router)\.tsx$/;
// Shared first-party code: the platform's lib and routes, the kit and core.
const sharedSource =
  /[\\/](?:apps[\\/]platform[\\/]src[\\/](?:lib|routes)|packages[\\/](?:ui|core)[\\/]src)[\\/]/;

// Brotli and gzip copies of every compressible file, made once at build time
// at the highest levels instead of on every response: the proxy serves them
// (file_server precompressed in deploy/proxy/Caddyfile) and keeps on-the-fly
// compression for anything without one. index.html is rendered by the API.
const compressible = /\.(?:js|css|svg|json|webmanifest|txt)$/;
function precompress(): Plugin {
  const brotli = promisify(brotliCompress);
  const gzipAsync = promisify(gzip);
  let outDir = "";
  return {
    name: "lictory-precompress",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async writeBundle() {
      const files = (await readdir(outDir, { recursive: true })).filter(
        (name) => compressible.test(name),
      );
      await Promise.all(
        files.map(async (name) => {
          const path = join(outDir, name);
          const source = await readFile(path);
          // Below about one packet compression saves nothing.
          if (source.length < 1024) return;
          const [br, gz] = await Promise.all([
            brotli(source, {
              params: {
                [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
                [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
                [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
              },
            }),
            gzipAsync(source, { level: constants.Z_BEST_COMPRESSION }),
          ]);
          if (br.length < source.length) await writeFile(`${path}.br`, br);
          if (gz.length < source.length) await writeFile(`${path}.gz`, gz);
        }),
      );
    },
  };
}

// The development server serves index.html itself, so it writes the runtime
// configuration the API's document handler writes in production. Builds keep
// the placeholder: nothing installation-specific is compiled into them.
function developmentConfig(env: Record<string, string>): Plugin {
  return {
    name: "lictory-development-config",
    apply: "serve",
    transformIndexHtml(html) {
      const site = env.SITE_URL?.trim();
      return html.replace("<!--app-head-->", () =>
        publicConfigTag({
          // Empty: the browser falls back to the page's own origin.
          siteUrl: site ? new URL(site).origin : "",
          legal: legalLinks(env),
          analytics: analyticsSettings(env),
        }),
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "");
  // Empty variables count as unset.
  const setting = (name: string, fallback: string) =>
    env[name]?.trim() ? env[name].trim() : fallback;
  const apiOrigin = setting("API_ORIGIN", "http://localhost:3002");
  const zeroOrigin = setting("ZERO_ORIGIN", "http://localhost:4848");
  const collaborationOrigin = setting(
    "COLLABORATION_ORIGIN",
    "http://localhost:3004",
  );
  const version = (
    JSON.parse(readFileSync(workspace("package.json"), "utf8")) as {
      version: string;
    }
  ).version;
  // One origin in development and previews: the API, zero-cache, the
  // collaboration service and the analytics relay sit behind the app's own
  // server, as in production.
  const proxy: Record<string, ProxyOptions> = {
    "/api": { target: apiOrigin, changeOrigin: false, xfwd: true },
    "/relay": { target: apiOrigin, changeOrigin: false, xfwd: true },
    "/zero": { target: zeroOrigin, ws: true, changeOrigin: true },
    // The browser's Origin is kept: the service accepts only PLATFORM_URL.
    "/collaboration": { target: collaborationOrigin, ws: true },
    "/_workspace": { target: apiOrigin, ws: true, xfwd: true },
  };
  const port = Number(setting("PORT", "3120"));
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    envDir: root,
    publicDir: workspace("packages/ui/public"),
    plugins: [
      react(),
      tailwindcss(),
      appearanceBoot(),
      appStatic(),
      developmentConfig(env),
      markDocumentStyles(),
      preloadFonts(),
      preloadLanguage(),
      preloadAppShell(),
      layers.plugin,
      precompress(),
    ],
    resolve: {
      alias: [
        {
          find: /^@lictory\/(core|ui|zero|machine-protocol)\/(.*)$/,
          replacement: workspace("packages/$1/src/$2"),
        },
        {
          find: /^@lictory\/platform\/(.*)$/,
          replacement: workspace("apps/platform/src/$1"),
        },
      ],
    },
    define: {
      "import.meta.env.VITE_APP_VERSION": JSON.stringify(version),
      // Shared browser modules read build settings under the website's
      // names. Analytics come from the runtime configuration instead
      // (lib/public-config), so the build carries none.
      "process.env.NEXT_PUBLIC_APP_VERSION": JSON.stringify(version),
      "process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN": JSON.stringify(""),
      "process.env.NEXT_PUBLIC_POSTHOG_HOST": JSON.stringify(""),
      "process.env.NEXT_PUBLIC_ANALYTICS_CONSENT": JSON.stringify(""),
    },
    server: { port, strictPort: true, proxy },
    preview: { port, strictPort: true, proxy },
    build: {
      outDir: "dist",
      emptyOutDir: true,
      // No source maps: the bundles are served publicly and no error
      // reporting service consumes them.
      sourcemap: false,
      target: "es2022",
      rolldownOptions: {
        output: {
          // A file's name carries a hash of its content and of the names it
          // imports, so a change renames every file that imports the changed
          // one. Shared code therefore stays out of the entry, which names
          // every page's chunk (router.tsx): a release that changes one page
          // renames that page and the small entry, and returning visitors
          // keep the rest. Libraries change only with dependency updates.
          codeSplitting: {
            groups: [
              // Libraries the first page needs.
              {
                name: "vendor",
                tags: ["$initial"],
                test: /[\\/]node_modules[\\/]/,
                priority: 3,
              },
              // Zero's client: every signed-in page, never the sign-in page.
              {
                name: "zero",
                test: /[\\/]node_modules[\\/]@rocicorp[\\/]zero[\\/]/,
                priority: 2,
              },
              // The signed-in layouts by layer (routeLayers above).
              // A group takes its modules' imports along, so the layer the
              // sign-in page shares comes first, and the shared shell before
              // the code only the layouts use.
              ...(
                [
                  "auth-vendor",
                  "auth-shared",
                  "shell-vendor",
                  "shell",
                  "layout",
                ] as const
              ).map((name, index) => ({
                name,
                test: (id: string) => layers.layer(id) === name,
                priority: 1.9 - index / 10,
              })),
              // The app's own code the first page needs, apart from the route
              // table.
              {
                name: "boot",
                tags: ["$initial"],
                test: (id) =>
                  !id.includes("node_modules") &&
                  !routeTable.test(id) &&
                  sharedSource.test(id),
                // Above the layout groups, which would otherwise take the
                // first page's modules along with their own imports.
                priority: 2.5,
              },
            ],
          },
        },
      },
    },
  };
});
