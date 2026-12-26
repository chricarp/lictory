import tls from "node:tls";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownAuthorities } from "@lictory/machine/authorities";

// A self-signed authority outside the public bundle.
const acme = `-----BEGIN CERTIFICATE-----
MIIBdDCCARmgAwIBAgIUDS3lYYuwdc9c38XIyrkM5V2IQQ0wCgYIKoZIzj0EAwIw
DzENMAsGA1UEAwwEQWNtZTAeFw0yNjEyMjUxNDUxNTZaFw0zNjEyMjIxNDUxNTZa
MA8xDTALBgNVBAMMBEFjbWUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASqpJ1A
Hw6aXDSvJnP8S0JlPH/Q7fXHDfPmIRcL4oIjPvH9u1Q4/P40DrERU/1ciiJ1jEgN
Th/tex7/jH0F5fOFo1MwUTAdBgNVHQ4EFgQUFFRfmC2Ct5ErtFZUpTVtpZOaBiEw
HwYDVR0jBBgwFoAUFFRfmC2Ct5ErtFZUpTVtpZOaBiEwDwYDVR0TAQH/BAUwAwEB
/zAKBggqhkjOPQQDAgNJADBGAiEAqLlm5eM4rRYzJX3yVEj90PKUflzthxl+4i5t
59P6/bECIQCtCdnyNOmJkny0los1b2Bu7SbtjXhV/p5bzAG1/OVSlA==
-----END CERTIFICATE-----`;

void test("jobs get a company's authority once, and none of the public ones", () => {
  // The same certificate as a system's store writes it differs in its line ends.
  const publicOnes = tls
    .getCACertificates("bundled")
    .map((pem) => `${pem.trim()}\n`);
  assert.equal(ownAuthorities([...publicOnes, acme, acme]).trim(), acme.trim());
  assert.equal(ownAuthorities(publicOnes), "");
});
