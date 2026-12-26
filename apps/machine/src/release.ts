import { existsSync, readFileSync } from "node:fs";
import {
  release as shape,
  type Release,
} from "@lictory/machine-protocol/releases";

/** The image sessions run in. A digest, so that nobody can change it behind a tag. */
export const ENGINE_IMAGE =
  "ghcr.io/chricarp/lictory-engine:0.1.17-a5902c459bc5@sha256:88e0da4d1aa5e88fd1b08bf2e4cb8f010cda26ada2d8aafd85878a956ef08246";

const file = new URL("release.json", import.meta.url);
/** What this program is. `scripts/build.ts` puts the file beside it; a checkout has none. */
export const release: Release = existsSync(file)
  ? shape.parse(JSON.parse(readFileSync(file, "utf8")))
  : { version: "0.0.0", image: ENGINE_IMAGE };
