import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentPackages,
  type AgentRelease,
} from "@lictory/machine-protocol/agent-versions";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { readConfig } from "@lictory/machine/config";
import { Broken } from "@lictory/machine/sandbox/agent-volumes";
import { containerHost } from "@lictory/machine/sandbox/container";

const image = process.env.LICTORY_E2E_IMAGE;
const { name } = agentPackages.pi;
const publishedAt = new Date(Date.now() - 5 * 86_400_000).toISOString();

void describe(
  "a coding agent is installed exactly as its vendor published it",
  { skip: !image, timeout: 120_000 },
  () => {
    const folder = mkdtempSync(join(tmpdir(), "lictory-packages-"));
    const nodeId = `test-${randomBytes(4).toString("hex")}`;
    const host = containerHost({
      nodeId,
      config: readConfig({
        LICTORY_URL: "http://127.0.0.1:1",
        LICTORY_MACHINE_IMAGE: image,
        LICTORY_MACHINE_PREFIX: "one-machine-test",
      }),
    });
    const agents = host.agents!;
    let registry: string;
    let server: string;
    const docker = (...args: string[]) =>
      execFileSync("docker", args).toString().trim();
    const known = new Map<string, Record<string, object>>();
    const served = (file: string) => join(folder, "served", file);
    const serve = () =>
      docker("cp", served("") + "/.", `${server}:/tmp/served`);

    /** Publishes a package and says what Lictory would know of it. */
    const publish = (
      its: string,
      version: string,
      program: string,
      more: object = {},
    ) => {
      const short = its.split("/")[1]!;
      const at = join(folder, `${short}-${version}`, "package");
      mkdirSync(at, { recursive: true });
      const manifest = { name: its, version, bin: { pi: "pi.js" }, ...more };
      writeFileSync(join(at, "package.json"), JSON.stringify(manifest));
      writeFileSync(join(at, "pi.js"), program);
      const file = `${short}-${version}.tgz`;
      execFileSync("tar", [
        "-czf",
        served(file),
        "-C",
        join(at, ".."),
        "package",
      ]);
      const integrity =
        "sha512-" +
        createHash("sha512")
          .update(readFileSync(served(file)))
          .digest("base64");
      const dist = { tarball: `${registry}/${file}`, integrity };
      const versions = { ...known.get(its), [version]: { ...manifest, dist } };
      known.set(its, versions);
      const time = Object.fromEntries(
        Object.keys(versions).map((v) => [v, publishedAt]),
      );
      writeFileSync(
        served(short + ".json"),
        JSON.stringify({ name: its, "dist-tags": {}, versions, time }),
      );
      serve();
      return integrity;
    };
    const pack = (
      version: string,
      program: string,
      more: object = {},
    ): AgentRelease => ({
      version,
      integrity: publish(name, version, program, more),
      publishedAt,
      parts: [],
    });
    const prints = (version: string) =>
      `#!/usr/bin/env node\nconsole.log("${version}");\n`;

    before(() => {
      mkdirSync(join(folder, "served"));
      // In a container: Docker may have a network that this process is not on.
      const program = `require("http").createServer((q, r) => {
      const file = "/tmp/served/" + decodeURIComponent(q.url).split("/").at(-1).replace(/(?<!\\.tgz)$/, ".json");
      require("fs").readFile(file, (missing, data) => { if (missing) r.statusCode = 404; r.end(data); });
    }).listen(8080)`;
      server = docker(
        "run",
        "--detach",
        "--rm",
        "--entrypoint=node",
        image!,
        "-e",
        program,
      );
      const format = "--format={{.NetworkSettings.Networks.bridge.IPAddress}}";
      registry = `http://${docker("inspect", format, server)}:8080`;
    });
    after(async () => {
      docker("rm", "--force", server);
      for (const left of await agents.list()) await agents.remove(left);
      await host.sweep();
      rmSync(folder, { recursive: true, force: true });
    });
    const install = (release: AgentRelease) =>
      agents.install({ id: "pi", ...release }, registry, "");

    void test("it runs in a job from a folder the job cannot change, and its scripts had no network", async () => {
      const reach = `node -e "fetch('${"${npm_config_registry}"}').then(()=>'open',()=>'closed').then(s=>require('fs').writeFileSync('net',s))"`;
      const release = pack("1.0.0", prints("1.0.0"), {
        scripts: { postinstall: reach },
      });
      await install(release);
      assert.deepEqual(await agents.list(), ["pi@1.0.0"]);
      const box = await host.open(
        randomBytes(8).toString("hex"),
        null,
        undefined,
        [{ id: "pi", version: "1.0.0" }],
      );
      try {
        assert.equal(
          (await box.run(["pi", "--version"])).stdout.trim(),
          "1.0.0",
        );
        const at = `/opt/agents/pi/node_modules/${name}`;
        assert.equal((await box.run(["cat", `${at}/net`])).stdout, "closed");
        assert.notEqual(
          (await box.run(["sh", "-c", `echo no > ${at}/pi.js`])).code,
          0,
        );
        // Used: it stays.
        assert.equal(await agents.remove("pi@1.0.0"), false);
      } finally {
        await box.destroy();
      }
      assert.equal(await agents.remove("pi@1.0.0"), true);
    });

    void test("a package that is not the one Lictory chose never runs", async () => {
      const chosen = pack("1.1.0", prints("1.1.0"));
      pack("1.1.0", prints("1.1.0") + "// changed\n");
      await assert.rejects(install(chosen), Broken);
      assert.deepEqual(await agents.list(), []);
    });

    void test("a program in an optional package is held to the same, though npm would leave it out", async () => {
      const part = {
        name: `${name}-linux`,
        file: "pi-coding-agent-linux-1.4.0.tgz",
      };
      const integrity = publish(part.name, "1.4.0", "", { os: ["linux"] });
      const main = pack("1.4.0", prints("1.4.0"), {
        optionalDependencies: { [part.name]: "1.4.0" },
      });
      const release = { ...main, parts: [{ name: part.name, integrity }] };
      writeFileSync(served(part.file), "something else");
      serve();
      await assert.rejects(install(release), Broken);
      docker("exec", "--user=root", server, "rm", `/tmp/served/${part.file}`);
      const failed = install(release);
      await assert.rejects(failed, (e) => !(e instanceof Broken));
      assert.deepEqual(await agents.list(), []);
    });

    void test("a version that does not start is the version's fault, a registry that is away is not", async () => {
      await assert.rejects(install(pack("1.2.0", "process.exit(1);")), Broken);
      const release = pack("1.3.0", prints("1.3.0"));
      const failed = agents.install(
        { id: "pi", ...release },
        "http://127.0.0.1:9",
        "",
      );
      await assert.rejects(failed, {
        message:
          /^This machine does not reach http:\/\/127\.0\.0\.1:9: connect ECONNREFUSED 127\.0\.0\.1:9\. /,
      });
      await assert.rejects(failed, (e) => !(e instanceof Broken));
      const refused = agents.install(
        { id: "pi", ...release },
        `${registry}/not/here/`,
        "",
      );
      docker(
        "exec",
        "--user=root",
        server,
        "rm",
        "/tmp/served/pi-coding-agent.json",
      );
      await assert.rejects(refused, { message: /^404 Not Found - GET http/ });
      serve();
      // The machine's own settings win.
      await agents.install(
        { id: "pi", ...release },
        "http://127.0.0.1:9",
        `registry=${registry}`,
      );
      assert.deepEqual(await agents.list(), ["pi@1.3.0"]);
    });
  },
);
