// npm packages the server bundles leave external because they load a native
// binary built for the platform they run on (src/service-bundle.mjs). The
// image installs them for its platform and keeps only their files
// (trace-runtime.mjs).
export const nativePackages = ["sharp", "@firecrawl/anydoc"];
