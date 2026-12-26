import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { chromium, type Page } from "@playwright/test";
import * as s from "@lictory/core/db/schema";
import { sessionCookie, sessionReader } from "@lictory/core/lib/session-cookie";
import { workspaceServer } from "@lictory/core/factory/workspaces/server";
import { workspaceClient } from "@lictory/core/factory/workspaces/client";
import { workspaceFixture } from "@lictory/core/factory/workspaces/workspace.test-helper";
import { report } from "@lictory/core/factory/machines/machines.test-helper";
import { WebSocket } from "ws";
import { ORCHESTRATION_PROTOCOL } from "@lictory/machine/engine/protocol";
import { WITHOUT_TERMINAL } from "@lictory/machine/engine/engine";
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
  ? await workspaceFixture(process.env.SCHEMA_TEST_DATABASE_URL, true)
  : null;
if (output && fixture)
  void test(
    "embedded and separate workspaces on the engine image",
    { timeout: 140000 },
    async () => {
      const { setup, colleague, login, db } = fixture;
      const portProbe = createServer().listen(0, "127.0.0.1");
      await once(portProbe, "listening");
      const { port } = portProbe.address() as AddressInfo;
      portProbe.close();
      const platform = "http://localhost:" + port;
      const hub = { db, platform };
      const client = workspaceClient();
      assert.ok(client, "Run `bun run workspace:client <engine image>` first.");
      const threadId = crypto.randomUUID();
      const { person, world, given, credential, attempt, node, as } =
        await setup(threadId);
      await db
        .update(s.runner)
        .set({ report: report({ engineVersion: client.version }) })
        .where(eq(s.runner.id, node.id));
      const path = "/_workspace/" + person.sessionId + "/";
      const cookie = sessionCookie({
        PLATFORM_URL: platform,
        BETTER_AUTH_SECRET: "workspace-browser-test-only-credential",
      });
      const lookup = sessionReader(db, cookie);
      const server = workspaceServer(hub, lookup, (_, res) =>
        res
          .writeHead(200, { "content-type": "text/html" })
          .end(
            '<!doctype html><title>Lictory</title><body style="margin:0"><iframe sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups" style="border:0;width:100vw;height:100vh"></iframe></body>',
          ),
      );
      const name = "one-space-" + crypto.randomUUID();
      const docker = (...args: string[]) =>
        execFileSync("docker", args, {
          encoding: "utf8",
          timeout: 20000,
        }).trim();
      let bin = "/opt/engine/apps/server/dist/bin.mjs";
      const data = "/lictory/data";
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
      // Whatever the browser blocks or cannot run is said here.
      const complaints: string[] = [];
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
          process.env.WORKSPACE_IMAGE ?? "lictory-engine:dev",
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
          bin = "/opt/lictory/engine/apps/server/dist/bin.mjs";
        const user = docker("exec", name, "id", "-u");
        docker(
          "exec",
          "--user",
          "0",
          name,
          "sh",
          "-ec",
          "mkdir -p /lictory /opt/agents/copilot; chown " +
            user +
            " /lictory /opt/agents/copilot",
        );

        const address = "http://" + docker("port", name, "3773/tcp");
        docker(
          "exec",
          name,
          "sh",
          "-ec",
          "cd /lictory; mkdir -p home data/userdata/themes workspace; cd workspace; git init -q; git config user.name Reviewer; git config user.email reviewer@example.test; echo 'export const cents = (price: number) => price * 100;' > totals.ts; git add .;git commit -qm Initial",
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
          "/lictory/workspace",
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
            workspaceRoot: "/lictory/workspace",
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
            pair: async (_ttl: number, terminal: boolean): Promise<unknown> =>
              JSON.parse(
                cli(
                  "auth",
                  "pairing",
                  "create",
                  "--ttl",
                  "60s",
                  ...(terminal
                    ? []
                    : WITHOUT_TERMINAL.flatMap((s) => ["--scope", s])),
                  "--json",
                ),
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
        const signIn = async (on: Page, loginId: string) => {
          const [login] = await db
            .select()
            .from(s.session)
            .where(eq(s.session.id, loginId));
          const signature = createHmac("sha256", cookie.secret)
            .update(login!.token)
            .digest("base64");
          await on.context().addCookies([
            {
              url: platform,
              name: cookie.name,
              value: encodeURIComponent(login!.token + "." + signature),
              httpOnly: true,
              sameSite: "Lax",
            },
          ]);
        };
        const listen = (on: Page) => {
          on.on("console", (m) => {
            if (m.type() === "error" || /Content Security/i.test(m.text()))
              complaints.push(m.text().slice(0, 300));
          });
          on.on("pageerror", (e) => complaints.push(e.message.slice(0, 300)));
          on.on("response", (r) => {
            if (r.status() >= 400)
              complaints.push(r.status() + " " + new URL(r.url()).pathname);
          });
        };
        const stranger = await browser.newPage();
        assert.equal((await stranger.goto(platform + path))?.status(), 401);
        await stranger
          .getByRole("link", { name: "Sign in", exact: true })
          .waitFor();
        await stranger.close();
        await signIn(page, person.loginId);
        listen(page);
        await page.goto(platform);
        let closed = 0;
        page.on("websocket", (ws) => ws.on("close", () => closed++));
        await page
          .locator("iframe")
          .evaluate((frame, url) => frame.setAttribute("src", url), path);
        const frame = page.frameLocator("iframe");
        await frame
          .getByText("The invoice totals now round", { exact: false })
          .first()
          .waitFor({ timeout: 18000 });
        await capture("embedded");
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
              "test -e /tmp/read-totals && cat /lictory/workspace/totals.ts",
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
        await page.goto(platform + path);
        await page
          .getByText("I checked rounding", { exact: false })
          .first()
          .waitFor({ timeout: 16000 });
        await page.waitForTimeout(1200);
        await capture("tab");
        assert.deepEqual(complaints, []);
        // Even its own scripts reach this session's engine and nothing more.
        const reaches = (url: string) =>
          page.evaluate(
            (url) =>
              fetch(url).then(
                (r) => r.status,
                () => "blocked",
              ),
            url,
          );
        assert.equal(await reaches(path + "api/auth/session"), 200);
        for (const url of [
          "/api/zero/query",
          "/_workspace/" + crypto.randomUUID() + "/api/auth/session",
        ])
          assert.equal(await reaches(url), "blocked");
        complaints.length = 0;

        // Nothing of it lies where the rest of Lictory keeps its things.
        await page.goto(platform);
        assert.deepEqual(
          await page.evaluate(async () => [
            Object.keys(localStorage),
            await indexedDB.databases(),
            Object.keys(sessionStorage).filter(
              (k) => !k.startsWith("lictory:workspace:"),
            ),
          ]),
          [[], [], []],
        );
        await page.goto(platform + path);

        // A colleague of the project, on a phone: the same conversation, and no shell.
        const cam = await as(await colleague(world));
        const phone = await browser.newPage({
          viewport: { width: 390, height: 844 },
          colorScheme: "dark",
        });
        listen(phone);
        await signIn(phone, cam.loginId);
        await phone.goto(platform + path);
        await phone
          .getByText("I checked rounding", { exact: false })
          .first()
          .waitFor({ timeout: 16000 });
        await phone.waitForTimeout(1200);
        await phone.screenshot({ path: output + "/phone-no-terminal.png" });
        await phone.setViewportSize({ width: 1440, height: 940 });
        await phone.waitForTimeout(500);
        const toggle = (on: Page) =>
          on.getByLabel("Toggle terminal drawer", { exact: true });
        assert.equal(await toggle(phone).count(), 0);
        await phone.keyboard.press("Control+j");
        await phone.keyboard.press("Control+`");
        await phone.waitForTimeout(500);
        assert.equal(
          await phone.locator('[data-terminal-owner="drawer"]').count(),
          0,
        );
        await phone.keyboard.press("Control+k");
        await phone.waitForTimeout(500);
        await phone.screenshot({ path: output + "/no-terminal.png" });
        assert.equal(await phone.getByText(/terminal/i).count(), 0);
        await phone.keyboard.press("Escape");
        // Given and taken while the page is open.
        const allow = (terminalAccess: boolean) =>
          db
            .update(s.projectMember)
            .set({ terminalAccess })
            .where(eq(s.projectMember.userId, cam.userId));
        await allow(true);
        await toggle(phone).first().click({ timeout: 15000 });
        await phone
          .locator('[data-terminal-owner="drawer"] canvas')
          .first()
          .waitFor({ timeout: 7500 });
        await allow(false);
        await toggle(phone)
          .first()
          .waitFor({ state: "detached", timeout: 15000 });
        await phone.close();

        const atLogout = closed;
        await db.delete(s.session).where(eq(s.session.id, person.loginId));
        await eventually(() => assert.ok(closed > atLogout), 6500);
        assert.equal((await page.goto(platform + path))?.status(), 401);
        await signIn(page, await login(person.userId));
        await page.goto(platform + path);
        await page
          .getByText("I checked rounding", { exact: false })
          .first()
          .waitFor({ timeout: 18000 });
        const before = closed;
        await attempt.end("completed");
        await eventually(() => assert.ok(closed > before), 6500);
        await capture("closed");
        assert.equal((await page.goto(platform + path))?.status(), 403);
        await capture("refused");
      } catch (error) {
        await capture("failure").catch(() => undefined);
        console.log(complaints);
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
