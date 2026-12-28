import { CapabilityError } from "@lictory/core/capabilities/core";
import { tr } from "@lictory/core/i18n/text";

// Packages with native binaries (deploy/docker/src/native-packages.mjs) load
// with their first use, not with the server, so the servers start without
// them. The image build proves they load in the runtime stage (Dockerfile);
// if one still fails (an image built for another platform, a damaged
// install), the request that needs it fails saying what failed and what to
// do, and the cause is logged once per package.
const reported = new Set<string>();

export async function loadNativePackage<T>(
  name: string,
  purpose: string,
  load: () => Promise<T>,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (!reported.has(name)) {
      reported.add(name);
      console.error(
        JSON.stringify({
          level: "error",
          event: "native_package.load_failed",
          package: name,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    throw new CapabilityError(
      "server",
      tr(
        "{purpose} is unavailable on this server: the {name} package did not load. An administrator finds the cause in the server log (native_package.load_failed); the server image must be built for this platform.",
        { purpose, name },
      ),
      { status: 503, kind: "native_package_unavailable" },
    );
  }
}
