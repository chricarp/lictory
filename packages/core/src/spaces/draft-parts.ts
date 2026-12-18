// Reading a live draft from its stored parts (a snapshot, then updates in
// order), shared by the collaboration service, sealing and recovery. Only
// Yjs: page and specification drafts both use it.
import * as Y from "yjs";

// Applies stored parts to a document in one transaction. Linear in their
// size, unlike `Y.mergeUpdates`, which is quadratic in the number of updates
// (measured: 10,000 typing updates take 1.7 s to merge, 100,000 take 3 min;
// applied here, 0.1 s and 0.6 s).
export function applyDraftParts(doc: Y.Doc, parts: readonly Uint8Array[]) {
  if (!parts.length) return;
  doc.transact(() => {
    for (const part of parts) Y.applyUpdate(doc, part);
  });
}

// The state of stored parts as one update (a garbage-collected document's
// state: deleted text is not carried along).
export function mergeDraftParts(parts: readonly Uint8Array[]): Uint8Array {
  if (!parts.length) return new Uint8Array([0, 0]);
  if (parts.length === 1) return parts[0]!;
  const doc = new Y.Doc();
  try {
    applyDraftParts(doc, parts);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}
