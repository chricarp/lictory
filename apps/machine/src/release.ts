import { existsSync, readFileSync } from "node:fs";
import {
  release as shape,
  type Release,
} from "@lictory/machine-protocol/releases";

/** The image sessions run in. A digest, so that nobody can change it behind a tag. */
export const ENGINE_IMAGE =
  "ghcr.io/chricarp/lictory-engine:0.1.17-5e5cc746798e@sha256:6fa7d49c770ffbeb2809431422d0f8a62adc4339b0797b5ed7e8b22f0da703f6";

const file = new URL("release.json", import.meta.url);
/** What this program is. `scripts/build.ts` puts the file beside it; a checkout has none. */
export const release: Release = existsSync(file)
  ? shape.parse(JSON.parse(readFileSync(file, "utf8")))
  : { version: "0.0.0", image: ENGINE_IMAGE };
