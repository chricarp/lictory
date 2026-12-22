// The page document engine (Tiptap schema, Yjs, Markdown) and the history
// engine built on it load with their first use, not with the process: most
// API requests and every worker job that does not write a page never need
// them (megabytes of heap). Import them through these, not statically,
// from modules on a server's startup path (spaces/commands, projections,
// reads and access).
export const pageDocument = () => import("@lictory/core/spaces/document");
export const pageHistory = () => import("@lictory/core/spaces/history");
