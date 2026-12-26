// Writes the engine image that machines and the API image use:
// bun run engine:pin ghcr.io/chricarp/lictory-engine:<tag>@sha256:<digest>
// With --check it only says whether that image was built from this commit's
// engine/, which its tag names (docs/operations/engine.md).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { ENGINE_IMAGE } from "@lictory/machine/release";

const image = process.argv[2] ?? "";
if (image === "--check") {
  const content = execFileSync("git", ["rev-parse", "HEAD:engine"], {
    encoding: "utf8",
  }).slice(0, 12);
  const pinned = /^ghcr\.io\/chricarp\/lictory-engine:[\d.]+-(\w+)@/.exec(
    ENGINE_IMAGE,
  )?.[1];
  if (pinned === content) process.exit(0);
  console.error(
    `engine/ is at ${content} and the pinned engine is not: ${ENGINE_IMAGE}\nPin the image that the Engine workflow published for it (docs/operations/engine.md).`,
  );
  process.exit(1);
}
if (!/^[a-z0-9./-]+:[\w.-]+@sha256:[a-f0-9]{64}$/.test(image)) {
  console.error(
    "Name the image as registry/name:tag@sha256:digest, as the Engine workflow prints it.",
  );
  process.exit(1);
}
for (const [path, place] of [
  ["../Dockerfile", /(?<=^ARG ENGINE_IMAGE=).*$/m],
  ["../apps/machine/src/release.ts", /(?<=ENGINE_IMAGE =\s+").*(?=")/],
] as const) {
  const file = new URL(path, import.meta.url);
  const text = readFileSync(file, "utf8");
  if (!place.test(text)) throw new Error(`${path} names no engine image.`);
  writeFileSync(file, text.replace(place, image));
}
console.log(`Pinned ${image}`);
