import { bundleService } from "../../deploy/docker/src/service-bundle.mjs";

// Bundles the collaboration service with the workspace and npm packages it
// imports (deploy/docker/src/service-bundle.mjs).
await bundleService(
  import.meta.dirname,
  { index: "src/index.ts" },
  process.argv[2] ?? "dist",
);
