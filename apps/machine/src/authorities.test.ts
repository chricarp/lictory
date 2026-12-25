import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownAuthorities } from "@lictory/machine/authorities";

void test("jobs get a company's authority once, and none of the public ones", () => {
  const folder = mkdtempSync(join(tmpdir(), "lictory-ca-"));
  try {
    const file = join(folder, "ca.pem");
    execFileSync(
      "openssl",
      `req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=Acme -keyout ${folder}/key -out ${file}`.split(
        " ",
      ),
      { stdio: "ignore" },
    );
    const acme = readFileSync(file, "utf8");
    // The same certificate as a system's store writes it differs in its line ends.
    const publicOnes = tls
      .getCACertificates("bundled")
      .map((pem) => `${pem.trim()}\n`);
    assert.equal(
      ownAuthorities([...publicOnes, acme, acme]).trim(),
      acme.trim(),
    );
    assert.equal(ownAuthorities(publicOnes), "");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
