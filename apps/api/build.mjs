import { bundleService } from "../../deploy/docker/src/service-bundle.mjs";

// Bundles the API with the workspace and npm packages it imports
// (deploy/docker/src/service-bundle.mjs). admin.js is the server command line
// for instance administration (src/admin-cli.ts), run by `lictory admin`
// inside the API container. An output directory argument builds elsewhere
// (production-environment test).
await bundleService(
  import.meta.dirname,
  { index: "src/index.ts", admin: "src/admin-cli.ts" },
  process.argv[2] ?? "dist",
);
