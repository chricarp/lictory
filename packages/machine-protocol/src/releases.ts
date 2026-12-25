import { z } from "zod";

/** In the root of the machine program's bundle. `version` names the bundle's exact content. */
export const release = z.object({
  version: z.string().regex(/^[0-9A-Za-z.-]{1,80}$/),
  /** The engine image this version was made with. */
  image: z.string().min(1).max(300),
});
export type Release = z.infer<typeof release>;
/** Beside the bundle, where Lictory finds it. */
export const releaseFile = release.extend({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
/** Where Lictory serves the script that installs the machine program, with its own address in it. */
export const INSTALLER_PATH = "/api/machine/install.sh";
export const bundlePath = (version: string) =>
  `/api/machine/releases/${version}.tar.gz`;
