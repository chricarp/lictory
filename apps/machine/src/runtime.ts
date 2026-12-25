/** The Node that runs the machine, and with it the engine. Bun runs the tests, and is not one. */
export const NODE = process.versions.bun ? "node" : process.execPath;
