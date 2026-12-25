import { existsSync, readFileSync } from "node:fs";
import {
  release as shape,
  type Release,
} from "@lictory/machine-protocol/releases";

/** The image sessions run in. A digest, so that nobody can change it behind a tag. */
export const ENGINE_IMAGE =
  "ghcr.io/chricarp/lictory-shift-engine:0.1.1@sha256:5fa7f13cb9b3bbed5b1e38ff25b0034d3f683837bf75788d230f90a237557028";

const file = new URL("release.json", import.meta.url);
/** What this program is. `scripts/build.ts` puts the file beside it; a checkout has none. */
export const release: Release = existsSync(file)
  ? shape.parse(JSON.parse(readFileSync(file, "utf8")))
  : { version: "0.0.0", image: ENGINE_IMAGE };
