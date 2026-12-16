-- With wal_level=logical every update logs the whole new row. A draft
-- snapshot over ~2 kB that compresses below it stays inline by default, so
-- each stored keystroke (sequence, updated_at) logged it again. With
-- toast_tuple_target 128 the toaster moves the compressed snapshot out of
-- line and an update that does not change it logs an 18-byte pointer. Rows
-- move when the snapshot is next rewritten (compaction). Storage parameter
-- only: no rewrite, ShareUpdateExclusiveLock. Not replicated (see the
-- publication), so Zero never sees an unchanged out-of-line value.
ALTER TABLE "space_draft" SET (toast_tuple_target = 128);--> statement-breakpoint
ALTER TABLE "specification_draft" SET (toast_tuple_target = 128);
