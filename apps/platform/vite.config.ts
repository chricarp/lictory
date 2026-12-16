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
import { loadRecoveryScript } from "./src/lib/load-recovery";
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

// The saved light/dark preference applies before the first paint, and a
// page whose code fails to load recovers instead of staying blank.
function appearanceBoot(): Plugin {
  return {
    name: "lictory-appearance-boot",
    transformIndexHtml(html) {
      return html
        .replace("/*appearance-boot*/", appearanceBootScript)
        .replace("/*load-recovery*/", loadRecoveryScript);
    },
  };
}

// Every page's text is set in Geist (fonts.css): the browser would request it
// only once the stylesheet is parsed and the first text laid out, then swap
// it in. Preloaded, it arrives beside the code. Geist Mono stays on demand.
function preloadSansFont(): Plugin {
  return {
    name: "lictory-preload-sans-font",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, context) {
        const font = Object.keys(context.bundle ?? {}).find((name) =>
          /\/geist-latin-wght-normal-[^/]+\.woff2$/.test(name),
        );
        if (!font) throw new Error("The Geist font is missing from the build.");
        return [
          {
            tag: "link",
            attrs: {
              rel: "preload",
              href: `/${font}`,
              as: "font",
              type: "font/woff2",
              crossorigin: "",
            },
            injectTo: "head",
          },
        ];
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
              candidate.facadeModuleId?.endsWith(`/src/${module}`),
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
        const script = `(function(){if(${authPaths}.test(location.pathname))return;${JSON.stringify(
          files.map((name) => `/${name}`),
        )}.forEach(function(h){var l=document.createElement("link");l.rel="modulepreload";l.crossOrigin="";l.href=h;document.head.appendChild(l)})})()`;
        return [{ tag: "script", children: script, injectTo: "head" }];
      },
    },
  };
}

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
      preloadSansFont(),
      preloadAppShell(),
      precompress(),
    ],
    resolve: {
      alias: [
        {
          find: /^@lictory\/(core|ui|zero)\/(.*)$/,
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
              // The app's own code the first page needs, apart from the route
              // table.
              {
                name: "boot",
                tags: ["$initial"],
                test: (id) =>
                  !id.includes("node_modules") &&
                  !routeTable.test(id) &&
                  sharedSource.test(id),
                priority: 1,
              },
            ],
          },
        },
      },
    },
  };
});
