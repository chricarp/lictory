import type * as Esbuild from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/** The compiled `inside.ts`, which `scripts/build.ts` puts here. */
declare const LICTORY_LEASH: string | undefined;

let made: string | undefined;
/** `inside.ts` with all it imports, as JavaScript. A checkout compiles it when it is first needed. */
export function leashProgram(): string {
  if (typeof LICTORY_LEASH === "string") return LICTORY_LEASH;
  return (made ??= compile());
}

function compile(): string {
  const require = createRequire(import.meta.url);
  const { buildSync } = require("esbuild") as typeof Esbuild;
  return buildSync({
    entryPoints: [fileURLToPath(new URL("inside.ts", import.meta.url))],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  }).outputFiles[0]!.text;
}
