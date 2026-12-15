import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { createAgent } from "@lictory/core/factory/agents";
import { factoryWrite, projectAgent } from "@lictory/core/factory/store";
import { seedWorkspace, signIn, withDb } from "../helpers/seed";

const TOKEN = "e2e-connector-token-0123456789";

// A tiny MCP server (Streamable HTTP, JSON answers) that wants a bearer
// token and offers two tools.
async function mcpServer() {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString("utf8")));
    req.on("end", () => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        res.writeHead(401).end();
        return;
      }
      if (req.method !== "POST") {
        res.writeHead(200).end();
        return;
      }
      const message = JSON.parse(raw) as { id?: number; method: string };
      if (message.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      const result =
        message.method === "initialize"
          ? {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "Analytics MCP", version: "1.0.0" },
            }
          : {
              tools: [
                {
                  name: "query_events",
                  description: "Count product events by day.",
                  inputSchema: { type: "object" },
                  annotations: { readOnlyHint: true },
                },
                {
                  name: "export_users",
                  description: "Export every user.",
                  inputSchema: { type: "object" },
                },
              ],
            };
      res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": "session-1",
      });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("an administrator connects an MCP server, chooses its tools and gives it to a hosted agent", async ({
  page,
}) => {
  const server = await mcpServer();
  try {
    const seeded = await seedWorkspace({
      name: "Connectors",
      key: "CON",
      users: ["Ada Admin"],
    });
    // A hosted agent (the workplace stream creates them in the browser).
    const agentId = await withDb(async (db) => {
      const agent = await createAgent(
        db,
        seeded.owner.id,
        seeded.organizationId,
        { name: "Ledger", handle: "ledger", kind: "external", access: "read" },
      );
      await factoryWrite(db, seeded.organizationId, async (tx) => {
        const [row] = await tx
          .update(s.agent)
          .set({ kind: "hosted" })
          .where(eq(s.agent.id, agent.id))
          .returning();
        await projectAgent(tx, row!);
      });
      return agent.id;
    });

    await signIn(page, seeded.owner.email);
    await page.goto(`/${seeded.slug}/settings/connectors`);
    await page.getByRole("button", { name: "Add connector" }).click();
    const form = page.getByRole("form", { name: "New connector" });
    await form.getByLabel("Name").fill("Product analytics");
    await form.getByLabel("MCP server URL").fill(server.url);
    await form.getByLabel("Token").fill(TOKEN);
    await form.getByRole("button", { name: "Add and test" }).click();

    // Listed, every tool off.
    const tools = page.getByRole("list", { name: "Product analytics tools" });
    await expect(tools.getByText("query_events")).toBeVisible();
    await expect(tools.getByText("Says read-only")).toBeVisible();
    await expect(
      page.getByRole("switch", { name: "Enable query_events" }),
    ).not.toBeChecked();
    await page.getByRole("switch", { name: "Enable query_events" }).click();
    await expect(
      page.getByRole("switch", { name: "Enable query_events" }),
    ).toBeChecked();
    await page.getByRole("switch", { name: "Enable export_users" }).click();
    await page
      .getByRole("checkbox", { name: "export_users asks a person first" })
      .click();
    await expect(
      page.getByRole("checkbox", { name: "export_users asks a person first" }),
    ).toBeChecked();
    await expect(page.getByText("2 of 2 tools")).toBeVisible();
    // The token is never shown again.
    await expect(page.getByText(TOKEN)).toHaveCount(0);

    // The owner gives the agent the connector on its page.
    await page.goto(`/${seeded.slug}/factory/agents/${agentId}`);
    const panel = page.getByRole("region", { name: "Connectors" });
    await expect(
      panel.getByText("export_users (asks first), query_events"),
    ).toBeVisible();
    await expect(
      page.getByText(/Connectors use the organization's token/),
    ).toBeVisible();
    const give = page.getByRole("checkbox", {
      name: "Give Ledger Product analytics",
    });
    await give.click();
    await expect(give).toBeChecked();
    await page.reload();
    await expect(
      page.getByRole("checkbox", { name: "Give Ledger Product analytics" }),
    ).toBeChecked();
    const assigned = await withDb((db) =>
      db
        .select()
        .from(s.agentConnector)
        .where(
          and(
            eq(s.agentConnector.organizationId, seeded.organizationId),
            eq(s.agentConnector.agentId, agentId),
          ),
        ),
    );
    expect(assigned).toHaveLength(1);
  } finally {
    await server.close();
  }
});
