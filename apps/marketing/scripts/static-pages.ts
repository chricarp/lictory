// Publishes the website without the React runtime. After `next build` exports
// it, every page is server-rendered HTML whose only client code is behaviors
// on that markup (src/behaviors) and the consent manager, so none needs
// hydration: this replaces Next.js's scripts and the page's inline React
// Server Components payload with one small module (scripts/static/site.ts) that
// runs the same behaviors and loads the consent manager on its own.
//
// The build fails when a page renders a client component that is not
// known to work without React (STATIC_CLIENT_COMPONENTS), or when anything of
// Next.js's runtime is left in a published page.
//
// Usage: bun scripts/static-pages.ts <export directory>

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";

const root = process.argv[2];
if (!root) throw new Error("Usage: static-pages.ts <export directory>");

/**
 * Client components a page may render: their markup works as it is
 * (links), they render nothing in HTML (the consent manager, behaviors), or
 * scripts/static/site.ts does what React did for them.
 */
const STATIC_CLIENT_COMPONENTS = new Set([
  // next/link, a plain <a> without the router: its default export, or the
  // whole CommonJS module (""), as Turbopack names it. No component of this
  // site is a default export (the consent manager is loaded on its own).
  "default",
  "",
  // Next.js's own boundaries and metadata icons.
  "OutletBoundary",
  "ViewportBoundary",
  "MetadataBoundary",
  "IconMark",
  "SiteBehaviors",
  "SiteConsent",
  "PrivacyPreferencesButton",
]);

// The variables the browser code reads, inlined as Next.js does: public
// settings by value, anything else as undefined.
const BROWSER_ENV = [
  "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN",
  "NEXT_PUBLIC_POSTHOG_HOST",
  "NEXT_PUBLIC_ANALYTICS_CONSENT",
  "NEXT_PUBLIC_APP_VERSION",
  "NEXT_PUBLIC_RELEASE_ASSETS",
  "APP_VERSION",
  "SITE_URL",
];

function htmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) return htmlFiles(file);
    return name.endsWith(".html") ? [file] : [];
  });
}

/** The page's React Server Components payload, as the HTML inlines it. */
function flightData(html: string) {
  let data = "";
  for (const [, chunk] of html.matchAll(
    /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g,
  ))
    data += JSON.parse(chunk!) as string;
  return data;
}

/** Export names of the client components a payload references. */
function clientComponents(flight: string) {
  // Turbopack writes a repeated string once, as its own row (`a:"Button"`),
  // and refers to it as "$a".
  const strings = new Map<string, string>();
  for (const [, id, text] of flight.matchAll(/^([0-9a-f]+):("[^\n]*")$/gm)) {
    try {
      strings.set(`$${id}`, JSON.parse(text!) as string);
    } catch {
      // Not a string row.
    }
  }
  const names = new Set<string>();
  for (const [, row] of flight.matchAll(/^[0-9a-f]+:I(\[.*\])$/gm)) {
    try {
      const name = String((JSON.parse(row!) as unknown[])[2]);
      names.add(strings.get(name) ?? name);
    } catch {
      names.add(row!);
    }
  }
  return names;
}

const define: Record<string, string> = {
  "process.env.NODE_ENV": JSON.stringify("production"),
};
for (const name of BROWSER_ENV) {
  const value = process.env[name];
  define[`process.env.${name}`] =
    value === undefined ? "undefined" : JSON.stringify(value);
}

// Under /_next/static/, like Next.js's own chunks: hashed, cached for a year,
// served without the Worker (wrangler.jsonc).
const outdir = path.join(root, "_next/static/site");
const entry = fileURLToPath(new URL("static/site.ts", import.meta.url));
const options = {
  outdir,
  entryNames: "[name]-[hash]",
  chunkNames: "[name]-[hash]",
  bundle: true,
  format: "esm",
  platform: "browser",
  // Next.js's default browser targets.
  target: ["chrome111", "edge111", "firefox111", "safari16.4"],
  tsconfig: fileURLToPath(new URL("../tsconfig.json", import.meta.url)),
  jsx: "automatic",
  minify: true,
  legalComments: "none",
  define,
  metafile: true,
  // "use client" directives mean nothing outside Next.js.
  logLevel: "error",
} satisfies BuildOptions;
// esbuild leaves `new Worker(new URL("./x.ts", import.meta.url))` as it is:
// build the worker first, then name its published file there.
const behaviors = fileURLToPath(new URL("../src/behaviors/", import.meta.url));
const worker = await build({
  ...options,
  entryPoints: [path.join(behaviors, "dots-worker.ts")],
});
const workerFile = path.basename(Object.keys(worker.metafile.outputs)[0]!);
const result = await build({
  ...options,
  entryPoints: [entry],
  splitting: true,
  plugins: [
    {
      name: "worker-file",
      setup(bundle) {
        bundle.onLoad(
          { filter: /behaviors[\\/]dots\.ts$/ },
          ({ path: file }) => {
            const source = readFileSync(file, "utf8");
            const contents = source.replace("./dots-worker.ts", workerFile);
            if (contents === source)
              throw new Error(`${file} no longer names ./dots-worker.ts.`);
            return { contents, loader: "ts" };
          },
        );
      },
    },
  ],
});
let script = "";
let scriptBytes = 0;
for (const [output, meta] of Object.entries(result.metafile.outputs)) {
  if (readFileSync(output, "utf8").includes("process.env"))
    throw new Error(
      `${output} reads process.env: add the variable to BROWSER_ENV in scripts/static-pages.ts.`,
    );
  // Chunks loaded with import() count as entry points too.
  if (meta.entryPoint && path.resolve(meta.entryPoint) === entry) {
    script = `/${path.relative(root, output).split(path.sep).join("/")}`;
    scriptBytes = meta.bytes;
  }
}
if (!script) throw new Error(`esbuild wrote no output for ${entry}.`);

const problems: string[] = [];
let published = 0;
for (const file of htmlFiles(root)) {
  const page = path.relative(root, file);
  const html = readFileSync(file, "utf8");
  const unknown = [...clientComponents(flightData(html))].filter(
    (name) => !STATIC_CLIENT_COMPONENTS.has(name),
  );
  if (unknown.length) {
    problems.push(
      `${page} renders client components that need React: ${unknown.join(", ")}. Give them a behavior (src/behaviors).`,
    );
    continue;
  }
  const stripped = html
    // Next.js's script preloads, its chunks, the bundler's bootstrap and the
    // inline payload. Stylesheets, fonts and the theme script stay.
    .replace(/<link rel="preload" as="script"[^>]*\/?>/g, "")
    .replace(
      /<script src="\/_next\/static\/chunks\/[^"]*"[^>]*><\/script>/g,
      "",
    )
    .replace(/<script id="_R_">[\s\S]*?<\/script>/g, "")
    .replace(/<script>\(?self\.__next_f[\s\S]*?<\/script>/g, "")
    .replace(
      "</head>",
      `<script type="module" src="${script}"></script></head>`,
    );
  if (
    /<script[^>]*src="\/_next\/static\/chunks\/|__next_f|TURBOPACK/.test(
      stripped,
    )
  ) {
    problems.push(`${page} still references the Next.js runtime.`);
    continue;
  }
  writeFileSync(file, stripped);
  published++;
}
if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
console.log(
  `${published} pages published without the React runtime; ${script} (${scriptBytes} bytes).`,
);
