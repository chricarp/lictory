// Writes the engine image that machines and the API image use:
// bun run engine:pin ghcr.io/chricarp/lictory-engine:<tag>@sha256:<digest>
import { readFileSync, writeFileSync } from "node:fs";

const image = process.argv[2] ?? "";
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
