import { assignedEnvironment } from "@lictory/machine-protocol/environment";
import { serviceVariables } from "@lictory/machine-protocol/service-variables";
import assert from "node:assert/strict";
import { test } from "node:test";
import { devContainerImage, servicesOf } from "@lictory/machine/setup";

void test("a job finds a service where its project put it", () => {
  const { services } = assignedEnvironment.parse({
    services: [
      {
        kind: "postgres",
        port: 5544,
        environment: { PGPORT: "5544", POSTGRES_USER: "ada@shop" },
      },
      { kind: "mysql", environment: { MYSQL_DATABASE: "shop" } },
      { kind: "redis" },
    ],
  });
  assert.partialDeepStrictEqual(serviceVariables(services), {
    DATABASE_URL: "postgres://ada%40shop:postgres@127.0.0.1:5544/ada%40shop",
    PGPORT: "5544",
    PGUSER: "ada@shop",
    PGDATABASE: "ada@shop",
    MYSQL_URL: "mysql://root:mysql@127.0.0.1:3306/shop",
    REDIS_URL: "redis://127.0.0.1:6379",
  });
});

void test("a dev container's image is found among comments, and nothing else counts as one", () => {
  assert.equal(
    devContainerImage(`{
      // "image": "not-this-one"
      "name": "Shop // main", /* the usual */
      "image": "mcr.microsoft.com/devcontainers/typescript-node:22",
      "forwardPorts": [3000, /* web */ ], // and no more
    }`),
    "mcr.microsoft.com/devcontainers/typescript-node:22",
  );
  for (const text of [
    "",
    "[]",
    "null",
    "{",
    '{"build":{}}',
    '{"image":"--privileged"}',
    '{"image":7}',
    // Each of these once took longer than anybody waits.
    "," + "//".repeat(5000) + "\nx",
    "," + "/**/".repeat(5000) + "x",
    "/*".repeat(5000),
  ])
    assert.equal(devContainerImage(text), null);
});

void test("a service has its kind's image, port and settings unless the project says otherwise", () => {
  const environment = assignedEnvironment.parse({
    services: [
      {
        kind: "postgres",
        image: "postgis/postgis:17",
        environment: { POSTGRES_DB: "shop" },
      },
      { kind: "image", image: "minio/minio", port: 9000 },
      { kind: "redis" },
    ],
  });
  assert.partialDeepStrictEqual(servicesOf(environment), [
    {
      image: "postgis/postgis:17",
      port: 5432,
      environment: { POSTGRES_DB: "shop" },
      user: null,
    },
    { label: "minio/minio", port: 9000, user: null },
    { port: 6379, user: "redis" },
  ]);
});
