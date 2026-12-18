import { bundleService } from "../../deploy/docker/src/service-bundle.mjs";

// Bundles the worker with the workspace and npm packages it imports
// (deploy/docker/src/service-bundle.mjs). An output directory argument builds
// elsewhere (production-environment test).
await bundleService(
  import.meta.dirname,
  { index: "src/index.ts" },
  process.argv[2] ?? "dist",
);
