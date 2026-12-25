import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { chromium } from "@playwright/test";
import * as s from "@lictory/core/db/schema";
import { sessionCookie, sessionReader } from "@lictory/core/lib/session-cookie";
import { workspaceServer } from "@lictory/core/factory/workspaces/server";
import { ticket, authorize } from "@lictory/core/factory/workspaces/access";
import { workspaceFixture } from "@lictory/core/factory/workspaces/workspace.test-helper";
import { addWorld } from "@lictory/core/factory/machines/machines.test-helper";
import { WebSocket } from "ws";
import { ORCHESTRATION_PROTOCOL } from "@lictory/machine/engine/protocol";
import { harnessSetup } from "@lictory/machine/engine/harness";
import {
  workspaceTheme,
  workspaceSettings,
} from "@lictory/machine/workspace-theme";
import { assignedEnvironment } from "@lictory/machine-protocol/environment";
import { startTunnels } from "@lictory/machine/tunnel";
import { eventually } from "@lictory/machine/test/check.test-helper";

// A local ACP program stands in for a model. The engine, browser and tunnel are real.
const agent = `#!/usr/bin/env node
if(process.argv.includes("--version")){console.log("scripted 1.0.0");process.exit(0)}
const {createInterface}=require("node:readline");
const {writeFileSync}=require("node:fs");
let folder;
const send=message=>console.log(JSON.stringify({jsonrpc:"2.0",...message}));
createInterface({input:process.stdin}).on("line",line=>{
  const {id,method,params}=JSON.parse(line);
  const answer=result=>send({id,result});
  if(method==="initialize") return answer({protocolVersion:1,agentCapabilities:{promptCapabilities:{}},agentInfo:{name:"Reviewer",version:"1.0.0"},authMethods:[]});
  if(method==="session/new"){ folder=params.cwd;return answer({sessionId:crypto.randomUUID()}); }
  if(method==="session/prompt") {
    const prompt=params.prompt.map(p=>p.text).join(" ");
    writeFileSync(folder+"/totals.ts","export const cents = (price: number) => Math.round(price * 100);\\n");
    const text=prompt.includes("rounding")?"I checked rounding on the invoice totals.":"The invoice totals now round to the nearest cent.";
    send({method:"session/update",params:{sessionId:params.sessionId,update:{sessionUpdate:"agent_message_chunk",messageId:crypto.randomUUID(),content:{type:"text",text}}}});
    return answer({stopReason:"end_turn"});
  }
  if(id!==undefined) send({id,error:{code:-32601,message:"Unknown method"}});
});
`;
const output = process.env.WORKSPACE_SCREENS;
const fixture = output
  ? await workspaceFixture(process.env.SCHEMA_TEST_DATABASE_URL)
  : null;
if (output && fixture)
  void test(
    "embedded and separate workspaces on the engine image",
    { timeout: 100000 },
    async () => {
      const { setup, db } = fixture;
      const portProbe = createServer().listen(0, "127.0.0.1");
      await once(portProbe, "listening");
      const { port } = portProbe.address() as AddressInfo;
      portProbe.close();
      const platform = "http://localhost:" + port;
      const hub = { db, domain: "localhost", platform };
      const threadId = crypto.randomUUID();
      const { person, world, given, credential, attempt } =
        await setup(threadId);
      const host = "http://" + person.sessionId + ".localhost:" + port;
      const cookie = sessionCookie({
        PLATFORM_URL: platform,
        BETTER_AUTH_SECRET: "workspace-browser-test-only-credential",
      });
      const lookup = sessionReader(db, cookie);
      const server = workspaceServer(hub, lookup, (_, res) =>
        res
          .writeHead(200, { "content-type": "text/html" })
          .end(
            '<!doctype html><title>Lictory</title><body style="margin:0"><iframe sandbox="allow-scripts allow-same-origin allow-forms" style="border:0;width:100vw;height:100vh"></iframe></body>',
          ),
      );
      const name = "one-space-" + crypto.randomUUID();
      const docker = (...args: string[]) =>
        execFileSync("docker", args, {
          encoding: "utf8",
          timeout: 20000,
        }).trim();
      let bin = "/opt/engine/apps/server/dist/bin.mjs";
      const data = "/shift/data";
      const cli = (...args: string[]) =>
        docker("exec", name, "node", bin, ...args, "--base-dir", data);
      const write = (path: string, text: string) =>
        execFileSync(
          "docker",
          ["exec", "-i", name, "sh", "-c", 'cat > "$1"', "sh", path],
          { input: text },
        );
      const browser = await chromium.launch();
      let stop: (() => void) | undefined;
      let engine: WebSocket | undefined;
      let started = false;
      mkdirSync(output, { recursive: true });
      const page = await browser.newPage({
        viewport: { width: 1440, height: 940 },
        colorScheme: "light",
      });
      const capture = (file: string) =>
        page.screenshot({ path: output + "/" + file + ".png" });
      try {
        server.listen(port, "127.0.0.1");
        docker(
          "run",
          "--name",
          name,
          "--pull=never",
          "-d",
          "-e",
          "T3CODE_TELEMETRY_ENABLED=false",
          "-e",
          "DO_NOT_TRACK=1",
          "-p",
          "127.0.0.1::3773",
          process.env.WORKSPACE_IMAGE ?? "lictory-shift-engine:try",
          "sleep",
          "150",
        );
        started = true;
        if (
          !docker(
            "exec",
            name,
            "sh",
            "-c",
            "if [ -f " + bin + " ]; then echo yes; fi",
          )
        )
          bin = "/opt/shift/engine/apps/server/dist/bin.mjs";
        const user = docker("exec", name, "id", "-u");
        docker(
          "exec",
          "--user",
          "0",
          name,
          "sh",
          "-ec",
          "mkdir -p /shift /opt/agents/copilot; chown " +
            user +
            " /shift /opt/agents/copilot",
        );

        const address = "http://" + docker("port", name, "3773/tcp");
        docker(
          "exec",
          name,
          "sh",
          "-ec",
          "cd /shift; mkdir -p home data/userdata/themes workspace; cd workspace; git init -q; git config user.name Reviewer; git config user.email reviewer@example.test; echo 'export const cents = (price: number) => price * 100;' > totals.ts; git add .;git commit -qm Initial",
        );
        const { settings, selection } = harnessSetup(
          {
            harness: "copilot",
            model: "default",
            options: {},
            gateway: null,
            environment: {},
            runtimeMode: "auto-accept-edits",
            helpers: [],
          },
          assignedEnvironment.parse({}),
        );
        write("/opt/agents/copilot/copilot", agent);
        docker(
          "exec",
          name,
          "sh",
          "-ec",
          "mkdir -p /opt/agents/copilot/bin; chmod +x /opt/agents/copilot/copilot; mv /opt/agents/copilot/copilot /opt/agents/copilot/bin/copilot",
        );
        docker(
          "exec",
          "--user",
          "0",
          name,
          "ln",
          "-sf",
          "/opt/agents/copilot/bin/copilot",
          "/usr/local/bin/copilot",
        );
        write(
          data + "/userdata/settings.json",
          JSON.stringify({ ...settings, ...workspaceSettings }),
        );
        write(
          data + "/userdata/themes/lictory.json",
          JSON.stringify(workspaceTheme),
        );
        docker(
          "exec",
          "-d",
          name,
          "node",
          bin,
          "serve",
          "--host",
          "0.0.0.0",
          "--port",
          "3773",
          "--base-dir",
          data,
          "--no-browser",
          "/shift/workspace",
        );
        await eventually(async () => {
          assert.ok((await fetch(address + "/.well-known/t3/environment")).ok);
        }, 20000);
        const token = cli(
          "auth",
          "session",
          "issue",
          "--token-only",
          "--label",
          "Lictory",
        );
        const headers = {
          authorization: "Bearer " + token,
          "x-t3-orchestration-protocol": ORCHESTRATION_PROTOCOL,
          "content-type": "application/json",
        };
        engine = new WebSocket(
          address.replace(/^http/, "ws") +
            "/ws?orchestrationProtocol=" +
            ORCHESTRATION_PROTOCOL,
          { headers },
        );
        await once(engine, "open");
        const projectId = crypto.randomUUID();
        const project = await fetch(address + "/api/projects/mutate", {
          method: "POST",
          headers,
          body: JSON.stringify({
            type: "project.create",
            projectId,
            commandId: crypto.randomUUID(),
            title: "Payments",
            workspaceRoot: "/shift/workspace",
          }),
        });
        await project.body?.cancel();
        assert.ok(project.ok);
        const launched = once(engine, "message");
        engine.send(
          JSON.stringify({
            _tag: "Request",
            id: "1",
            tag: "orchestration.launchThread",
            headers: [],
            payload: {
              commandId: crypto.randomUUID(),
              threadId,
              projectId,
              title: "Review invoice totals",
              modelSelection: selection,
              runtimeMode: "auto-accept-edits",
              interactionMode: "default",
              workspaceStrategy: { type: "root" },
              initialMessage: {
                text: "Round invoice totals to the nearest cent.",
                attachments: [],
              },
            },
          }),
        );
        const answer: unknown = (await launched)[0];
        assert.ok(Buffer.isBuffer(answer));
        assert.match(answer.toString(), /"Success"/);
        const door = {
          engine: {
            address,
            pair: async (): Promise<unknown> =>
              JSON.parse(
                cli("auth", "pairing", "create", "--ttl", "60s", "--json"),
              ),
          },
          workspaceSignal: new AbortController().signal,
        };
        stop = startTunnels([platform], credential, {
          attempt: (id) => (id === given.attemptId ? door : null),
          signIns: {
            terminal: async () => {
              throw new Error();
            },
          },
        });
        const signIn = async (loginId: string) => {
          const [login] = await db
            .select()
            .from(s.session)
            .where(eq(s.session.id, loginId));
          const signature = createHmac("sha256", cookie.secret)
            .update(login!.token)
            .digest("base64");
          await page.context().addCookies([
            {
              url: platform,
              name: cookie.name,
              value: encodeURIComponent(login!.token + "." + signature),
              httpOnly: true,
              sameSite: "Lax",
            },
          ]);
        };
        await signIn(person.loginId);
        const open = async () => (await ticket(hub, person)).url;
        await page.goto(platform);
        const link = await open();
        const stranger = await browser.newPage();
        const denied = stranger.waitForResponse((r) => r.status() === 403);
        await stranger.goto(link, { waitUntil: "commit" });
        await denied;
        await stranger.close();
        let closed = 0;
        page.on("websocket", (ws) => ws.on("close", () => closed++));
        page.on("response", (r) => {
          if (r.status() >= 400)
            console.log(r.status(), new URL(r.url()).pathname);
        });
        page.on("pageerror", (e) => console.log(e.message.slice(0, 100)));
        await page
          .locator("iframe")
          .evaluate((frame, url) => frame.setAttribute("src", url), link);
        const frame = page.frameLocator("iframe");
        await frame
          .getByText("The invoice totals now round", { exact: false })
          .first()
          .waitFor({ timeout: 18000 });
        await capture("embedded");
        const cookies = await page.context().cookies(host);
        assert.ok(
          cookies.some(
            (c) =>
              c.httpOnly && c.secure && c.sameSite === "None" && c.partitionKey,
          ),
        );
        const compose = frame.locator('[data-testid="composer-editor"]').last();
        await compose.click();
        await page.keyboard.type("Check rounding on the invoice totals");
        await page.keyboard.press("Enter");
        await frame
          .getByText("I checked rounding", { exact: false })
          .first()
          .waitFor({ timeout: 12000 });
        const messages = await db
          .select()
          .from(s.agentSessionInput)
          .where(eq(s.agentSessionInput.sessionId, person.sessionId));
        assert.ok(
          messages.some(
            (m) =>
              m.data.memberId === threadId &&
              m.data.text === "Check rounding on the invoice totals",
          ),
        );
        await capture("reply");
        await frame
          .getByLabel("Toggle terminal drawer", { exact: true })
          .first()
          .click();
        await frame
          .locator('[data-terminal-owner="drawer"] canvas')
          .first()
          .waitFor({ timeout: 7500 });
        await frame.locator('[data-terminal-owner="drawer"]').first().click();
        await page.waitForTimeout(900);
        await page.keyboard.type("cat totals.ts && touch /tmp/read-totals");
        await page.keyboard.press("Enter");
        await eventually(() =>
          assert.match(
            docker(
              "exec",
              name,
              "sh",
              "-c",
              "test -e /tmp/read-totals && cat /shift/workspace/totals.ts",
            ),
            /Math.round/,
          ),
        );
        await page.waitForTimeout(500);
        await capture("terminal");
        await frame
          .getByLabel("Toggle terminal drawer", { exact: true })
          .first()
          .click();
        await frame.getByText("Changes", { exact: true }).first().click();
        const file = frame.locator("[data-diff-file-key]").first();
        await file.waitFor({ timeout: 12000 });
        if ((await file.getAttribute("aria-expanded")) === "false")
          await file.click();
        await frame
          .getByLabel("Collapse totals.ts", { exact: true })
          .first()
          .waitFor({ timeout: 10000 });
        await page.waitForTimeout(2000);
        await page.keyboard.press("Escape");
        await capture("diff");
        await frame
          .getByLabel("Toggle right panel", { exact: true })
          .first()
          .click();
        await page.emulateMedia({ colorScheme: "dark" });
        await page.goto(await open(), { waitUntil: "commit" });
        await page
          .getByText("I checked rounding", { exact: false })
          .first()
          .waitFor({ timeout: 16000 });
        await page.waitForTimeout(1200);
        await capture("tab");
        const strict = (await page.context().cookies(host)).find(
          (c) => c.sameSite === "Strict",
        );
        assert.ok(strict?.httpOnly);
        await authorize(hub, person.sessionId, strict.value);
        await assert.rejects(
          ticket(hub, {
            ...person,
            userId: world.ada,
            loginId: await fixture.login(world.ada),
          }),
        );
        const other = await addWorld(db);
        await assert.rejects(
          ticket(hub, {
            ...person,
            userId: other.owner,
            organizationId: other.organizationId,
            loginId: await fixture.login(other.owner),
          }),
        );
        const atLogout = closed;
        await db.delete(s.session).where(eq(s.session.id, person.loginId));
        await eventually(() => assert.ok(closed > atLogout), 6500);
        await assert.rejects(authorize(hub, person.sessionId, strict.value));
        assert.equal((await page.goto(host))?.status(), 403);
        person.loginId = await fixture.login(person.userId);
        await signIn(person.loginId);
        await page.goto(await open(), { waitUntil: "commit" });
        await page
          .getByText("I checked rounding", { exact: false })
          .first()
          .waitFor({ timeout: 18000 });
        const fresh = (await page.context().cookies(host)).find(
          (c) => c.sameSite === "Strict",
        );
        assert.ok(fresh?.httpOnly);
        await authorize(hub, person.sessionId, fresh.value);
        const before = closed;
        await attempt.end("completed");
        await eventually(() => assert.ok(closed > before), 6500);
        assert.equal((await page.goto(host))?.status(), 403);
        await assert.rejects(authorize(hub, person.sessionId, fresh.value));
      } catch (error) {
        await capture("failure").catch(() => undefined);
        console.log(page.frames().map((f) => new URL(f.url()).pathname));
        throw error;
      } finally {
        engine?.close();
        stop?.();
        server.close();
        server.closeAllConnections();
        await browser.close();
        if (started) docker("rm", "-f", name);
      }
    },
  );
