import type { APIRequestContext } from "@playwright/test";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import { startTask } from "@lictory/core/factory/tasks";
import { run } from "@lictory/core/factory/machines/machines.test-helper";
import { seedAgent, seedMachine, seedRepository } from "./factory";
import { machineFor } from "./machine";
import { seedWorkspace, withDb } from "./seed";

export async function taskStory(request: APIRequestContext) {
  const w = await seedWorkspace({
    name: "Northwind",
    key: "SHOP",
    users: ["Ada Lovelace", "Grace Hopper"],
    parts: { work: false, factory: true },
  });
  const take = await machineFor(w);
  const repo = await seedRepository(w, "northwind/storefront");
  const forge = await seedAgent(w, "Forge", {
    mayStartTasks: true,
    model: "big",
  });
  const builder = await seedAgent(w, "Builder", { model: "big" });
  const tester = await seedAgent(w, "Tester", { model: "big" });
  const reviewer = await seedAgent(w, "Reviewer", { model: "big" });
  const { session } = await withDb((db) => {
    installFactoryLoop(db);
    return startTask(
      db,
      { userId: w.owner.id },
      {
        organizationId: w.organizationId,
        projectId: w.projectId,
        repositoryId: repo.id,
        mutationId: crypto.randomUUID(),
        agentId: forge.id,
        prompt: "Speed up product search without changing the order.",
      },
    );
  });
  const lead = await take();
  await lead.message(
    "The same search takes two seconds on a cold cache. I’ll split up indexing, tests and a review of the query plan.",
  );
  async function start() {
    for (const [agent, prompt] of [
      [builder, "Index product names"],
      [tester, "Check the order of tied results"],
      [reviewer, "Review the query plan"],
    ] as const) {
      await lead.call(request, "startAgentTask", {
        agentId: agent.id,
        mutationId: crypto.randomUUID(),
        prompt,
      });
    }
    const machine = await seedMachine(w, "Atlas");
    await withDb(async (db) => {
      installFactoryLoop(db);
      const build = await run(db, machine);
      await build.say("message", {
        itemId: "build",
        text: "I’m checking accented names against the index.",
      });
    });
  }
  async function wait() {
    await lead.call(request, "waitForAgentTasks", { mode: "all" });
    await lead.end("I’ll check the three branches together.");
  }
  async function fail() {
    const tests = await take();
    await tests.end("", {
      outcome: "failed",
      error: "Two products with the same score changed places.",
    });
  }
  async function finish(ending: "failed" | "completed") {
    const tests = await take();
    await tests.end("Ties kept their original order in all six cases.");
    await lead.end(
      ending === "completed"
        ? "The query plan looks good. I kept the original ranking."
        : "",
      {
        outcome: ending,
        error:
          ending === "failed" ? "Could not finish the search update." : null,
      },
    );
  }
  return { ...w, forge, session, start, wait, fail, finish };
}
