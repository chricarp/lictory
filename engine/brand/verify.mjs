import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { compound } from "./copy.mjs";

// Allow technical identifiers (t3.json, t3-code, @t3tools, local storage keys,
// RPC identifiers and minifier variables) and the third-party license inventory. A URL object's /favicon.ico is a web
// preview request for another site. Only the app's HTML can name its icon.
export function verify(client, license) {
  const read = (p) => readFileSync(join(client, p), "utf8");
  for (const path of readdirSync(client, { recursive: true })) {
    if (!/\.(js|html|svg|css|webmanifest)$/.test(path)) continue;
    const contents = read(path);
    const bad =
      new RegExp(compound.source, "u").exec(contents) ??
      /(?:Lictory Shift|lictory-shift|\/shift\.svg|T3 (?:Code|Chat|Connect|Tools|threads?|server|environment|feedback)|t3\.codes\b|M33\.4509 93V47|apple-touch-icon\.png|t3-black-web)/.exec(
        contents,
      );
    if (bad)
      throw new Error(
        path +
          " still contains " +
          contents.slice(Math.max(0, bad.index - 50), bad.index + 70),
      );
  }
  if (!read("notices.txt").includes(license))
    throw new Error("The workspace must serve the MIT notice.");
  if (
    /\bShift\b/.test(read("notices.txt")) ||
    !read("notices.txt").includes("GeistMono")
  )
    throw new Error("Check the workspace name and font notices.");
  if (
    !read("lictory.svg").includes('id="lictory-mark"') ||
    !read("third-party-licenses.json").length
  )
    throw new Error("Check the app icon and licence inventory.");
  const html = read("index.html");
  if (
    !html.includes("<title>Lictory</title>") ||
    html.includes("favicon.ico") ||
    !html.includes('"/_workspace/app/lictory.svg"') ||
    /(?:src|href)="\/(?!_workspace\/app\/)/.test(html) ||
    JSON.parse(read("manifest.webmanifest")).name !== "Lictory"
  )
    throw new Error("Check the workspace title, icons and paths.");
  if (!JSON.parse(read("workspace.json")).version)
    throw new Error(
      "The workspace must name the engine version it belongs to.",
    );
}
