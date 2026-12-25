import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import type { z } from "zod";
import {
  type assignment,
  claimRequest,
  CREDENTIAL_PREFIX,
  enrollRequest,
  eventsRequest,
  finishRequest,
  heartbeatRequest,
  inputsRequest,
  NODE_API,
  releaseRequest,
  sessionRequest,
  workRequest,
} from "@lictory/machine-protocol/protocol";
import type { NodeEvent } from "@lictory/machine-protocol/events";

// The machine's side of the protocol is what is tested here. This answers it from memory, by the
// rules Lictory's own server keeps: one live attempt for each session, every write fenced by its
// lease, saved work handed to the next attempt. It holds no work for the machine to lean on.

type Attempt = {
  id: string;
  machine: string;
  generation: number;
  lease: string;
  until: number;
  state: "running" | "completed" | "failed" | "released" | "lost" | "parked";
  events: number;
  gatewayKey: string;
  token: string;
  /** What its last call to a model came back with. */
  model: number;
};
type Session = {
  id: string;
  prompt: string;
  state: "queued" | "running" | "waiting" | "completed" | "failed";
  /** Why it waits, when it does. */
  waits: string | null;
  attempts: Attempt[];
  events: (NodeEvent & { attempt: string })[];
  /** What was said since the last attempt ended. */
  news: string | null;
  saved: { ref: string | null; sha: string } | null;
  /** The work the code host did not take. */
  work: { head: string; bundle: Buffer } | null;
  conversation: Buffer | null;
  publishOnly: boolean;
  finished: z.output<typeof finishRequest> | null;
};
type Repository = {
  url: string;
  credential: { username: string; password: string };
};
type Machine = { id: string; name: string; credential: string };

class Refused extends Error {
  readonly status: number;
  readonly kind: string;
  readonly more: object;
  constructor(status: number, kind: string, more: object = {}) {
    super(kind);
    this.status = status;
    this.kind = kind;
    this.more = more;
  }
}
const secret = () => randomBytes(24).toString("hex");
const BRANCH = (id: string) => `lictory/${id}`;

export class StubLictory {
  readonly machines: Machine[] = [];
  readonly sessions = new Map<string, Session>();
  /** Every call of a tool of Lictory's, with whose token it came. */
  readonly tools: { session: string; name: string }[] = [];
  /** Tokens the model may still use. Null: nobody set a budget. */
  budget: number | null = null;
  modelCalls = 0;
  readonly #tokens = new Set<string>();
  readonly #leaseSeconds: number;
  readonly #parkSeconds: number;
  readonly #repository: Repository;
  #server: Server | null = null;
  #port = 0;

  constructor(input: {
    leaseSeconds: number;
    parkSeconds: number;
    repository: Repository;
  }) {
    this.#leaseSeconds = input.leaseSeconds;
    this.#parkSeconds = input.parkSeconds;
    this.#repository = input.repository;
  }
  get url() {
    return `http://127.0.0.1:${this.#port}`;
  }
  async open(): Promise<void> {
    const server = createServer((req, res) => void this.#answer(req, res));
    server.listen(this.#port, "127.0.0.1");
    await once(server, "listening");
    this.#port = (server.address() as AddressInfo).port;
    this.#server = server;
  }
  /** As a process that is killed: every connection breaks, and what it knew is in its database. */
  close(): void {
    this.#server?.closeAllConnections();
    this.#server?.close();
    this.#server = null;
  }

  invite(): string {
    const token = `join-${secret()}`;
    this.#tokens.add(token);
    return token;
  }
  start(steps: object[]): Session {
    const id = randomUUID();
    const session: Session = {
      id,
      prompt: `Do this.\n\n${script(steps)}`,
      state: "queued",
      waits: null,
      attempts: [],
      events: [],
      news: null,
      saved: null,
      work: null,
      conversation: null,
      publishOnly: false,
      finished: null,
    };
    this.sessions.set(id, session);
    return session;
  }
  /** What somebody says to a session that waits without a machine. The next attempt begins with it. */
  tell(session: Session, text: string): void {
    session.news = text;
    this.resume(session);
  }
  /** Lets a session go on that waited for something that is over. */
  resume(session: Session): void {
    session.state = "queued";
    session.waits = null;
  }

  async #answer(req: IncomingMessage, res: ServerResponse) {
    const reply = (status: number, body: unknown) => {
      if (Buffer.isBuffer(body))
        res
          .writeHead(status, { "content-type": "application/octet-stream" })
          .end(body);
      else
        res
          .writeHead(status, { "content-type": "application/json" })
          .end(JSON.stringify(body));
    };
    try {
      const body = await buffer(req);
      const bearer = (req.headers.authorization ?? "").replace("Bearer ", "");
      const path = req.url!.split("?")[0]!;
      // Live workspaces are not part of the drills.
      if (path.endsWith("/tunnel")) throw new Refused(404, "invalid");
      if (path === "/healthz") reply(200, { ok: true });
      else if (path === "/api/mcp") reply(200, this.#tool(bearer, body));
      else if (path === "/api/machine/model/v1/chat/completions")
        reply(200, this.#model(bearer));
      else if (path.startsWith(NODE_API))
        reply(200, await this.#call(path.slice(NODE_API.length), bearer, body));
      else throw new Refused(404, "invalid");
    } catch (error) {
      if (!(error instanceof Refused)) console.error(error);
      const { status, kind, more } =
        error instanceof Refused ? error : new Refused(400, "invalid");
      reply(status, {
        error: { kind, message: `Refused: ${kind}.`, ...more },
      });
    }
  }

  #all() {
    return [...this.sessions.values()];
  }
  /** What no longer has a lease is lost, and its session goes to whoever asks next. */
  #expire() {
    for (const session of this.#all()) {
      const attempt = live(session);
      if (!attempt || attempt.until > Date.now()) continue;
      attempt.state = "lost";
      session.state = "queued";
    }
  }
  #holder(key: "gatewayKey" | "token", value: string) {
    this.#expire();
    for (const session of this.#all()) {
      const attempt = live(session);
      if (attempt && value && attempt[key] === value)
        return { session, attempt };
    }
    throw new Refused(401, "unauthorized");
  }

  #tool(bearer: string, body: Buffer) {
    const { session } = this.#holder("token", bearer);
    const { id, method, params } = JSON.parse(String(body)) as {
      id: number;
      method: string;
      params: { name: string };
    };
    if (method === "tools/call")
      this.tools.push({ session: session.id, name: params.name });
    const text = `Session ${session.id}`;
    const result =
      method === "tools/call"
        ? { content: [{ type: "text", text }] }
        : method === "tools/list"
          ? { tools: [] }
          : {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "lictory", version: "1" },
            };
    return { jsonrpc: "2.0", id, result };
  }
  /** Reserves before it asks, so that calls at the same time cannot spend the same tokens. */
  #model(bearer: string) {
    const { attempt } = this.#holder("gatewayKey", bearer);
    const cost = 700;
    if (this.budget !== null && this.budget < cost) {
      attempt.model = 402;
      throw new Refused(402, "invalid");
    }
    if (this.budget !== null) this.budget -= cost;
    this.modelCalls++;
    attempt.model = 200;
    return {
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "Thought." },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 600, completion_tokens: 100, total_tokens: cost },
    };
  }

  async #call(path: string, bearer: string, raw: Buffer): Promise<unknown> {
    // Some calls carry a line of JSON and then bytes.
    const cut = raw.indexOf("\n");
    const line = cut < 0 ? raw : raw.subarray(0, cut);
    const body: unknown = JSON.parse(String(line));
    const bytes =
      cut < 0 ? Buffer.alloc(0) : Buffer.from(raw.subarray(cut + 1));
    this.#expire();
    if (path === "/enroll") {
      const { token, name } = enrollRequest.parse(body);
      if (!this.#tokens.delete(token)) throw new Refused(401, "unauthorized");
      const id = randomUUID();
      const credential = CREDENTIAL_PREFIX + secret();
      this.machines.push({ id, name, credential });
      return { nodeId: id, credential, organization: "Acme", pool: "Default" };
    }
    const machine = this.machines.find((m) => m.credential === bearer);
    if (!machine) throw new Refused(401, "unauthorized");
    if (path === "/plans") return { plans: [] };
    if (path === "/heartbeat") return this.#heartbeat(machine, body);
    if (path === "/claim") return this.#claim(machine, body);
    const [, , id = "", ...step] = path.split("/");
    return this.#step(machine, id, step.join("/"), body, bytes);
  }
  #heartbeat(machine: Machine, body: unknown) {
    const { attempts } = heartbeatRequest.parse(body);
    return {
      acceptsWork: true,
      leaseSeconds: this.#leaseSeconds,
      attempts: attempts.map(({ attemptId, leaseToken }) => {
        const attempt = this.#all()
          .flatMap((s) => s.attempts)
          .find((a) => a.id === attemptId);
        const held =
          attempt?.state === "running" &&
          attempt.machine === machine.name &&
          attempt.lease === leaseToken;
        if (held) attempt.until = Date.now() + this.#leaseSeconds * 1000;
        return { attemptId, held };
      }),
    };
  }
  async #claim(machine: Machine, body: unknown) {
    const { wait, freeSlots } = claimRequest.parse(body);
    const until = Date.now() + wait * 1000;
    do {
      this.#expire();
      const session = this.#all().find((s) => s.state === "queued");
      if (session && freeSlots > 0)
        return { assignment: this.#assign(machine, session) };
      await sleep(100);
    } while (Date.now() < until && this.#server);
    return { assignment: null };
  }
  #assign(machine: Machine, session: Session): z.input<typeof assignment> {
    const attempt: Attempt = {
      id: randomUUID(),
      machine: machine.name,
      generation: session.attempts.length + 1,
      lease: secret(),
      until: Date.now() + this.#leaseSeconds * 1000,
      state: "running",
      events: 0,
      gatewayKey: `lgw_${secret()}`,
      token: `lses_${secret()}`,
      model: 200,
    };
    session.attempts.push(attempt);
    session.state = "running";
    return {
      attemptId: attempt.id,
      leaseToken: attempt.lease,
      generation: attempt.generation,
      job: {
        id: session.id,
        name: "PAY-1",
        title: "Fix the rounding",
        prompt: [session.prompt, session.news].filter(Boolean).join("\n\n"),
        continuation:
          attempt.generation > 1
            ? (session.news ?? "Another machine has your work now. Continue.")
            : null,
        publishOnly: session.publishOnly,
        interactive: false,
        url: `${this.url}/sessions/${session.id}`,
        trailers: [`Lictory-Session: ${session.id}`],
      },
      repository: {
        cloneUrl: this.#repository.url,
        baseBranch: "main",
        branch: BRANCH(session.id),
        fresh: false,
        resumeRef: session.work ? null : (session.saved?.ref ?? null),
        resumeSha: session.work?.head ?? session.saved?.sha ?? null,
        setupCommand: null,
      },
      profile: {
        harness: "copilot",
        model: "big",
        options: {},
        environment: {},
        runtimeMode: "auto-accept-edits",
        gateway: {
          baseUrl: "/api/machine/model/v1",
          key: attempt.gatewayKey,
          wires: ["openai-chat"],
        },
      },
      lictory: { mcpUrl: "/api/mcp", token: attempt.token },
      inputCursor: 0,
      deadline: new Date(Date.now() + 600_000).toISOString(),
      maxSeconds: 600,
      parkSeconds: this.#parkSeconds,
    };
  }

  async #step(
    machine: Machine,
    id: string,
    step: string,
    body: unknown,
    bytes: Buffer,
  ): Promise<unknown> {
    const { leaseToken } = body as { leaseToken: string };
    const session = this.#all().find((s) =>
      s.attempts.some((a) => a.id === id),
    );
    const attempt = session?.attempts.find((a) => a.id === id);
    if (
      !session ||
      attempt?.state !== "running" ||
      attempt.machine !== machine.name ||
      attempt.lease !== leaseToken
    )
      throw new Refused(409, "lease_lost");
    switch (step) {
      case "start":
      case "diff":
      case "files":
        return {};
      case "git-credential":
        return { ...this.#repository.credential, expiresAt: null };
      case "secrets":
        return { secrets: [] };
      case "ended":
        return { ended: [] };
      case "session":
        sessionRequest.parse(body);
        session.conversation = bytes.length ? bytes : null;
        return {};
      case "session/read":
        return session.conversation ?? Buffer.alloc(0);
      case "work":
        session.work = { head: workRequest.parse(body).head, bundle: bytes };
        return {};
      case "work/read":
        return session.work?.bundle ?? Buffer.alloc(0);
      case "events":
        return this.#events(session, attempt, body);
      case "inputs": {
        const { wait } = inputsRequest.parse(body);
        const until = Date.now() + wait * 1000;
        while (Date.now() < until && this.#server && live(session) === attempt)
          await sleep(50);
        return { inputs: [] };
      }
      case "finish":
        return this.#finish(session, attempt, body);
      case "release": {
        const given = releaseRequest.parse(body);
        attempt.state = given.parked ? "parked" : "released";
        session.state = given.parked ? "waiting" : "queued";
        session.waits = given.parked ? "person" : null;
        if (given.cause === "host") this.#hold(session, "host", given.done);
        return {};
      }
      default:
        throw new Refused(404, "invalid");
    }
  }
  #hold(session: Session, on: string, done?: object) {
    session.state = "waiting";
    session.waits = on;
    session.publishOnly = done !== undefined;
  }
  #events(session: Session, attempt: Attempt, body: unknown) {
    for (const event of eventsRequest.parse(body).events) {
      if (event.seq <= attempt.events) continue;
      if (event.seq !== attempt.events + 1)
        throw new Refused(409, "sequence_gap", { acked: attempt.events });
      attempt.events = event.seq;
      session.events.push({ ...event, attempt: attempt.id });
      if (event.type === "checkpoint") {
        const { ref, sha } = event.data as { ref: string; sha: string };
        session.saved = { ref, sha };
        session.work = null;
      }
    }
    return { acked: attempt.events };
  }
  #finish(session: Session, attempt: Attempt, body: unknown) {
    const ending = finishRequest.parse(body);
    attempt.state = ending.outcome;
    session.finished = ending;
    if (ending.outcome === "failed" && attempt.model === 402)
      this.#hold(session, "budget");
    else if (ending.outcome === "completed" && ending.publication === "kept")
      this.#hold(session, "host", {});
    else {
      session.state = ending.outcome;
      session.work = null;
    }
    return {};
  }
}

const live = (session: Session) =>
  session.attempts.find((a) => a.state === "running");
export const branchOf = (session: Session) => BRANCH(session.id);
export const script = (steps: object[]) =>
  `\`\`\`steps\n${JSON.stringify(steps)}\n\`\`\``;
export type { Session, Attempt };
