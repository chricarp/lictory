import assert from "node:assert/strict";
import { test } from "node:test";
import { CapabilityError, httpStatus } from "@lictory/core/capabilities/core";
import { loadNativePackage } from "@lictory/core/lib/native-package";

void test("a native package that does not load fails its request saying what failed, and logs the cause once", async () => {
  const logged: string[] = [];
  const original = console.error;
  console.error = (line: string) => logged.push(line);
  try {
    const missing = `@lictory/missing-native-${crypto.randomUUID()}`;
    for (let attempt = 0; attempt < 2; attempt++)
      await assert.rejects(
        loadNativePackage(
          "sharp",
          "Processing profile photos",
          () => import(missing),
        ),
        (error: unknown) => {
          assert.ok(error instanceof CapabilityError);
          assert.equal(httpStatus(error), 503);
          assert.equal(error.details.kind, "native_package_unavailable");
          assert.match(
            error.message,
            /^Processing profile photos is unavailable on this server: the sharp package did not load\./,
          );
          return true;
        },
      );
    assert.equal(logged.length, 1);
    const entry = JSON.parse(logged[0]!) as Record<string, string>;
    assert.equal(entry.event, "native_package.load_failed");
    assert.equal(entry.package, "sharp");
    assert.match(entry.message!, /missing-native/);
  } finally {
    console.error = original;
  }
  // A package that loads is returned as is.
  const loaded = await loadNativePackage(
    "sharp",
    "Processing profile photos",
    () => import("sharp"),
  );
  assert.equal(typeof loaded.default, "function");
});
