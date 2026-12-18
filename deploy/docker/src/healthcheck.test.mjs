import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../healthcheck", import.meta.url));
const statuses = { "/readyz": 200, "/created": 204, "/draining": 503 };
let server;
let port;

beforeAll(async () => {
  server = createServer((request, response) => {
    response.writeHead(statuses[request.url] ?? 404).end("x");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});
afterAll(() => server.close());

// The server answers in this process, so the check runs asynchronously.
function check(args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn("bash", [script, ...args], {
      env: { PATH: process.env.PATH, ...env },
    });
    child.on("exit", (code) => resolve(code));
  });
}

describe("lictory-healthcheck", () => {
  test("passes on a 2xx answer and fails on any other", async () => {
    expect(await check(["/readyz", String(port)])).toBe(0);
    expect(await check(["/created", String(port)])).toBe(0);
    expect(await check(["/draining", String(port)])).toBe(1);
    expect(await check(["/missing", String(port)])).toBe(1);
  });

  test("uses $PORT when no port is given", async () => {
    expect(await check(["/readyz"], { PORT: String(port) })).toBe(0);
  });

  test("fails when nothing listens", async () => {
    const closed = createServer();
    await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const unused = closed.address().port;
    await new Promise((resolve) => closed.close(resolve));
    expect(await check(["/readyz", String(unused)])).toBe(1);
  });

  test("needs a path", () => {
    expect(spawnSync("bash", [script]).status).not.toBe(0);
  });
});
