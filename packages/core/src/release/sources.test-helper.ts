import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// What the ratchet tests in this folder read: the repository's own
// JavaScript and TypeScript, tracked or new but not ignored by git.

export const repository = fileURLToPath(
  new URL("../../../../", import.meta.url),
);

export function sources(self: string) {
  const listed = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: repository, encoding: "utf8" },
  );
  return listed
    .split("\0")
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && file !== self);
}

// The files ESLint never lints (its global ignores), asked of ESLint itself
// from the repository root, where it is installed.
export function ignoredByESLint(files: string[]) {
  if (!files.length) return new Set<string>();
  const script = `
    const { ESLint } = await import("eslint");
    const eslint = new ESLint();
    const files = JSON.parse(process.argv[1]);
    const ignored = [];
    for (const file of files) if (await eslint.isPathIgnored(file)) ignored.push(file);
    console.log(JSON.stringify(ignored));`;
  const output = execFileSync("bun", ["-e", script, JSON.stringify(files)], {
    cwd: repository,
    encoding: "utf8",
  });
  return new Set(JSON.parse(output) as string[]);
}
