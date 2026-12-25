import assert from "node:assert/strict";
import { test } from "node:test";
import { projectEnvironment, projectSecretName } from "./environment";

const takes = (name: string) =>
  projectEnvironment.safeParse({ variables: { [name]: "x" } }).success;

void test("a project's variables cannot have a name that Lictory sets", () => {
  for (const name of ["STAGE", "CI", "NODE_ENV", "DATABASE_URL"])
    assert.ok(takes(name), name);
  for (const name of [
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_AUTH_TOKEN",
    "OPENAI_API_KEY",
    "COPILOT_PROVIDER_API_KEY",
    "LICTORY_GATEWAY_KEY",
    "HOME",
    "PATH",
    "NODE_OPTIONS",
    "COREPACK_NPM_REGISTRY",
    "DISABLE_AUTOUPDATER",
    "HTTPS_PROXY",
    "YARN_HTTPS_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "GIT_SSL_CAINFO",
    "GIT_CONFIG_GLOBAL",
    "SSH_AUTH_SOCK",
    "lower",
  ])
    assert.ok(!takes(name), name);
  // A product that calls a model has a key, too.
  assert.ok(projectSecretName.safeParse("OPENAI_API_KEY").success);
});
