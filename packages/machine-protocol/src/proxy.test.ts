import assert from "node:assert/strict";
import { test } from "node:test";
import { proxyFor } from "./proxy";

const direct = (noProxy: string, host: string, port: number) =>
  proxyFor(
    { host, port, secure: true },
    { HTTPS_PROXY: "proxy.test:3128", NO_PROXY: noProxy },
  ) === null;

for (const [noProxy, host, port, expected] of [
  ["registry.test:5000", "registry.test", 5000, true],
  ["registry.test:5000", "registry.test", 443, false],
  ["registry.test:5000", "eu.registry.test", 5000, true],
  [".registry.test:5000", "eu.registry.test", 5000, true],
  ["*.registry.test", "eu.registry.test", 443, true],
  ["registry.test", "registry.test", 5000, true],
  ["registry.test", "notregistry.test", 443, false],
  ["Registry.Test", "registry.test", 443, true],
  ["other.test, 10.1.2.3:8443", "10.1.2.3", 8443, true],
  ["10.1.2.3:8443", "10.1.2.3", 443, false],
  ["[fd00::12]:8443", "fd00::12", 8443, true],
  ["[fd00::12]:8443", "[fd00::12]", 443, false],
  ["[fd00::12]", "[fd00::12]", 443, true],
  ["fd00:0:0::12", "fd00::12", 443, true],
  ["*", "anything.test", 443, true],
  ["*:8443", "anything.test", 443, false],
  ["", "anything.test", 443, false],
  [" , ", "anything.test", 443, false],
] as const)
  void test(`NO_PROXY=${noProxy} and ${host} port ${port}: direct ${expected}`, () => {
    assert.equal(direct(noProxy, host, port), expected);
  });

void test("each kind of address has its own proxy, and lower case wins", () => {
  const env = {
    HTTP_PROXY: "http://plain.test",
    HTTPS_PROXY: "http://a.test",
    https_proxy: "b.test:1",
  };
  const to = (secure: boolean) =>
    proxyFor({ host: "x.test", port: 1, secure }, env)?.href;
  assert.equal(to(true), "http://b.test:1/");
  assert.equal(to(false), "http://plain.test/");
  assert.equal(proxyFor({ host: "x.test", port: 1, secure: true }, {}), null);
});
