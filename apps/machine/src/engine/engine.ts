import {
  workspaceTheme,
  workspaceSettings,
} from "@lictory/machine/workspace-theme";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { projectVariables } from "@lictory/machine/environment";
import type { NodeEventType, Usage } from "@lictory/machine-protocol/events";
import { told } from "@lictory/machine-protocol/told";
import type {
  AssignedAgent,
  Assignment,
  JobInput,
} from "@lictory/machine-protocol/protocol";
import type { Redactor } from "@lictory/machine/redact";
import type { Exit } from "@lictory/machine/sandbox/leash";
import type { Sandbox } from "@lictory/machine/sandbox/sandbox";
import { EngineClient, EngineRefused } from "@lictory/machine/engine/client";
import { harnessSetup, type Setup } from "@lictory/machine/engine/harness";
import { Members, type Thread } from "@lictory/machine/engine/members";
import { busy } from "@lictory/machine/engine/leftovers";
import type { Picture } from "@lictory/machine/engine/pictures";
import {
  packSession,
  unpackSession,
  type About,
} from "@lictory/machine/engine/session";
import type {
  ShellItem,
  StreamItem,
  ThreadShell,
  TurnItem,
} from "@lictory/machine/engine/protocol";
import {
  answerTo,
  Transcript,
  type OpenRequest,
  type TranscriptPort,
} from "@lictory/machine/engine/transcript";
import { preload } from "@lictory/machine/engine/upstream";

type Answer = Extract<JobInput, { kind: "answer" }>;
export type Result = {
  outcome: "completed" | "failed" | "interrupted";
  error: string | null;
};

const READY_MS = 90_000;
/** The engine's usual permissions of a person, less its terminal and the granting of further access. */
export const WITHOUT_TERMINAL = [
  "orchestration:read",
  "orchestration:operate",
  "settings:write",
  "providers:manage",
  "environment:maintain",
  "preview:operate",
  "diagnostics:read",
  "source-control:write",
  "filesystem:read",
  "filesystem:write",
];
/** An agent that stays quiet this long between turns is done. */
const SETTLE_MS = 700;
/** How often to look at commands the agent left running, and how long they may keep the job at most. */
const LEFTOVERS_MS = 10_000;
const MAX_LEFTOVERS_MS = 30 * 60_000;

/** The end of the engine's log. Its start prints a pairing code, large and secret, that helps nobody here. */
const said = (output: string) =>
  output
    .split("\n")
    .filter(
      (line) =>
        line.trim() &&
        !/[█▀▄]|token|pair|Connection string|sudo |docker exec|password|secret|authorization/i.test(
          line,
        ),
    )
    .join("\n")
    .slice(-600);
export class EngineKilled extends Error {}
const ended = (exit: Exit, output: string) => {
  const cause = new Error(
    said([exit.error, exit.signal ?? `Exit ${exit.code}`, output].join("\n")),
  );
  return exit.signal === "SIGKILL" || exit.code === 137
    ? new EngineKilled("The agent was killed.", { cause })
    : new Error("The agent stopped unexpectedly.", { cause });
};

/** Agents' conversations from an earlier attempt, and what to say to go on with them. */
export type Kept = {
  archive: Buffer;
  prompt: string;
  pictures?: Picture[];
};
/** A turn that ends in failure this soon after them did not get far with them. */
const RESUMED_MS = 120_000;
/** The same for every attempt of a job, so its conversations can go on. */
const stable = (kind: string, jobId: string) => {
  const hex = createHash("sha256")
    .update(`lictory/${kind}/${jobId}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** One attempt's engine, driven only through its public interface. */
export class Engine {
  readonly #sandbox: Sandbox;
  readonly #redact: Redactor;
  #threadId = "";
  readonly emit: (
    type: NodeEventType,
    data: Record<string, unknown>,
  ) => boolean;
  /** Every conversation of the job. An engine serves one job, so all of its threads are the job's. */
  readonly #threads = new Map<string, Thread>();
  #members?: Members;
  onActivity: () => void = () => undefined;
  isLead(id: string) {
    return id === this.#threadId;
  }
  restate() {
    if (!this.#members) return;
    this.#members.reset();
    for (const thread of this.#threads.values())
      this.#members.update(thread, this.#threadId);
  }
  get working() {
    return (
      this.#members?.nativeWorking === true ||
      this.#transcripts.some((t) => t.activeRun && !t.waiting)
    );
  }
  get worktrees() {
    // Shared children working inside an isolated checkout share its checkpoint too.
    const seen = new Set<string>();
    return [...this.#threads.values()].flatMap(({ id, shell }) => {
      if (!shell?.worktreePath || !shell.branch || seen.has(shell.worktreePath))
        return [];
      const parent = shell.lineage?.parentThreadId;
      const owner = parent && this.#threads.get(parent)?.shell;
      if (owner && owner.branch && owner.worktreePath === shell.worktreePath)
        return [];
      seen.add(shell.worktreePath);
      const name = this.#helpers.get(shell.providerInstanceId)?.name;
      return [
        {
          id,
          path: shell.worktreePath,
          branch: shell.branch,
          ...(name && { name }),
        },
      ];
    });
  }
  #helpers: Setup["helpers"] = new Map();
  #client: EngineClient | null = null;
  #token = "";
  #url = "";
  #stopped = false;
  #idle = false;
  /** A person interrupted it. What it left running wakes nobody up. */
  #cut = false;
  #idleSince = 0;
  /** A message was sent to a quiet agent: its turn is coming although no run shows it yet. */
  readonly #expecting = new Map<string, { after: number; until: number }>();
  #timer: NodeJS.Timeout | null = null;
  /** Commands the agent left running: since when the job waits for them, and what they did so far. */
  #leftovers: { since: number; watch: ReturnType<typeof busy> } | null = null;
  /** What the kept conversations belong to. Null until there are any. */
  #about: About | null = null;
  /** Something happened since they were last read. */
  #news = false;
  /** Starts over without the kept conversations. Null: they were not needed, or it did. */
  #afresh: { until: number; start: () => Promise<void> } | null = null;
  #resuming = false;
  /** The earlier conversation that was of no use. */
  #left: string | null = null;
  /** Every thread of an earlier attempt is known. */
  #known = false;
  /** Answers collected for a request that asks several questions. */
  readonly #answers = new Map<string, Record<string, unknown>>();
  /** The agent's turn ended and nothing else is about to start. */
  onIdle: (result: Result) => void = () => undefined;
  onWorking: () => void = () => undefined;
  onCheckpoint: () => void = () => undefined;
  /** The engine is gone and will not come back. */
  onLost: (error: Error) => void = () => undefined;

  constructor(input: {
    sandbox: Sandbox;
    emit: (type: NodeEventType, data: Record<string, unknown>) => boolean;
    redact: Redactor;
  }) {
    this.#sandbox = input.sandbox;
    this.#redact = input.redact;
    this.emit = input.emit;
  }

  #open(
    id: string,
    shell: ThreadShell | null,
    metered: boolean,
    past = false,
  ): Thread {
    const helper = shell && this.#helpers.get(shell.providerInstanceId);
    const agent = shell && {
      id,
      participantId: helper?.id,
      name: (helper?.name ?? (shell.title || "Subagent")).slice(0, 80),
    };
    const port: TranscriptPort = {
      emit: (type, data) => {
        // It is at work: going on where it is beats starting over.
        if (type !== "error") this.#afresh = null;
        return this.emit(type, {
          ...data,
          memberId: id,
          ...(agent && { agent }),
        });
      },
      partial: (text) => this.#redact.partial(text),
      item: async (itemId) =>
        (
          (await this.#client!.call("orchestration.getTurnItem", {
            threadId: id,
            itemId,
          })) as {
            item: TurnItem | null;
          }
        ).item,
      helper: (instanceId) => this.#helpers.get(instanceId ?? "")?.name,
      refuse: (requestId, why, questions) => {
        const respond = (body: Record<string, unknown>) =>
          this.#command(id, {
            type: "runtime-request.respond",
            commandId: randomUUID(),
            requestId,
            ...body,
          });
        // Not every agent hears a reason with a no, and to a question the reason is the answer.
        void (
          questions
            ? respond({
                answers: Object.fromEntries(
                  questions.map((q) => [q.id, q.multiSelect ? [why] : why]),
                ),
              })
            : respond({ decision: "decline", feedback: why }).catch(() =>
                respond({ decision: "decline" }),
              )
        ).catch(() => undefined);
      },
      checkpoint: () => this.onCheckpoint(),
      changed: () => {
        this.#news = true;
        this.#members?.update(thread, this.#threadId);
        this.onActivity();
        this.#look();
      },
      workspace: this.#sandbox.paths.workspace,
    };
    const thread: Thread = {
      id,
      shell,
      steer: false,
      started: new Date().toISOString(),
      ended: null,
      transcript: new Transcript(port, past),
      metered,
    };
    this.#threads.set(id, thread);
    return thread;
  }
  get #lead(): Transcript {
    return this.#threads.get(this.#threadId)!.transcript;
  }
  /** Before it starts there is none. */
  get #first(): Thread | undefined {
    return this.#threads.get(this.#threadId);
  }
  get #transcripts(): Transcript[] {
    return [...this.#threads.values()].map((t) => t.transcript);
  }

  get summary(): string | null {
    return this.#first?.transcript.summary ?? null;
  }
  /** What the agents say they used, without those whose calls Lictory's gateway counts. */
  get usage(): Usage | null {
    let total: Usage | null = null;
    for (const { transcript, metered } of this.#threads.values()) {
      const used = metered ? null : transcript.usage;
      if (!used) continue;
      total ??= {
        inputTokens: 0,
        cachedInputTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
      };
      total.inputTokens += used.inputTokens;
      total.cachedInputTokens += used.cachedInputTokens;
      total.cacheWriteTokens += used.cacheWriteTokens;
      total.outputTokens += used.outputTokens;
    }
    return total;
  }
  async written(): Promise<void> {
    await Promise.all(this.#transcripts.map((t) => t.written()));
  }

  // For the live workspace tunnel: where this engine listens, and how a person's browser signs in to it.
  get address(): string {
    return this.#url;
  }
  /** A one-time pairing credential for this engine alone. It dies with the attempt. */
  async pair(ttlSeconds: number, terminal: boolean): Promise<unknown> {
    const { paths, engine } = this.#sandbox;
    const result = await this.#sandbox.run(
      [
        ...engine,
        "auth",
        "pairing",
        "create",
        "--base-dir",
        paths.data,
        "--ttl",
        `${ttlSeconds}s`,
        ...(terminal ? [] : WITHOUT_TERMINAL.flatMap((s) => ["--scope", s])),
        "--json",
      ],
      { cwd: paths.home, timeoutMs: 30_000 },
    );
    if (result.code !== 0)
      throw new Error("The engine did not create a pairing link.");
    return JSON.parse(result.stdout);
  }

  async #write(path: string, text: string) {
    const { paths } = this.#sandbox;
    const { code, stderr } = await this.#sandbox.run(
      [
        "sh",
        "-c",
        'umask 077 && mkdir -p "$(dirname "$1")" && cat > "$1"',
        "sh",
        path,
      ],
      { stdin: text, cwd: paths.root, timeoutMs: 30_000 },
    );
    if (code !== 0) throw new Error(`Cannot write ${path}: ${stderr.trim()}`);
  }

  /**
   * Starts the server and the agent's first turn. With `kept` the agents go on in their earlier
   * conversations; without, or when those are of no use here, `prompt` tells them everything.
   */
  async start(
    work: Assignment,
    prompt: string,
    shared: Record<string, string>,
    signal: AbortSignal,
    kept: Kept | null = null,
    pictures: Picture[] = [],
  ) {
    const { paths, engine } = this.#sandbox;
    const reach = <A extends AssignedAgent>(agent: A): A => ({
      ...agent,
      gateway: agent.gateway && {
        ...agent.gateway,
        baseUrl: this.#sandbox.serverUrl(agent.gateway.baseUrl),
      },
    });
    const agents = [work.profile, ...work.profile.helpers];
    for (const { gateway, environment } of agents)
      this.#redact.add(gateway?.key, ...Object.values(environment));
    const setup = harnessSetup(
      { ...reach(work.profile), helpers: work.profile.helpers.map(reach) },
      {
        ...work.environment,
        mcpServers: Object.fromEntries(
          Object.entries(work.environment.mcpServers).map(([name, server]) => [
            name,
            "url" in server
              ? { ...server, url: this.#sandbox.serverUrl(server.url) }
              : server,
          ]),
        ),
      },
    );
    this.#helpers = setup.helpers;
    this.#members = new Members(work.profile, this.#helpers, (data) =>
      this.emit("agent", data),
    );
    this.#threadId = stable("thread", work.job.id);
    const about: About = {
      harness: work.profile.harness,
      job: this.#threadId,
      thread: this.#threadId,
      project: stable("project", work.job.id),
    };
    const conversationOf = work.job.conversationOf ?? work.job.id;
    const resumed =
      kept &&
      (await unpackSession(
        this.#sandbox,
        { ...about, job: stable("thread", conversationOf) },
        kept.archive,
      ));
    if (resumed) {
      this.#threadId = about.thread = resumed.thread;
      about.project = resumed.project;
    }
    const projectId = about.project;
    await this.#write(
      `${paths.data}/userdata/themes/lictory.json`,
      JSON.stringify(workspaceTheme),
    );
    await this.#write(
      `${paths.data}/userdata/settings.json`,
      JSON.stringify({ ...setup.settings, ...workspaceSettings }),
    );
    for (const file of setup.files)
      await this.#write(`${paths.home}/${file.path}`, file.text);
    const changes = `${paths.data}/lictory.mjs`;
    await this.#write(changes, preload());

    this.#url = await this.#sandbox.start(
      (port, host) => [
        "serve",
        "--host",
        host,
        "--port",
        String(port),
        "--base-dir",
        paths.data,
        "--no-browser",
        paths.workspace,
      ],
      {
        ...projectVariables(work.environment, "agent", shared),
        T3CODE_TELEMETRY_ENABLED: "false",
        DO_NOT_TRACK: "1",
        NO_UPDATE_NOTIFIER: "1",
      },
      changes,
    );
    void this.#sandbox.ended.then((exit) => {
      if (!this.#stopped) this.onLost(ended(exit, this.#sandbox.output()));
    });
    await this.#ready(signal);

    try {
      const issued = await this.#sandbox.run(
        [
          ...engine,
          "auth",
          "session",
          "issue",
          "--base-dir",
          paths.data,
          "--token-only",
          "--label",
          "Lictory",
        ],
        { cwd: paths.home, timeoutMs: 60_000, signal },
      );
      this.#token = issued.stdout.trim();
      if (issued.code !== 0 || !this.#token)
        throw new Error("The engine could not start a session.", {
          cause: new Error(said(issued.stderr)),
        });
    } catch (error) {
      // Docker exec can fail just before the container's exit reaches its watcher.
      const exit = await Promise.race([
        this.#sandbox.ended,
        sleep(1000, null, { ref: false }),
      ]);
      if (exit) throw ended(exit, this.#sandbox.output());
      throw error;
    }
    this.#redact.add(this.#token);

    await this.#connect();
    const client = this.#client!;
    const project = {
      commandId: randomUUID(),
      projectId,
      title: work.job.name,
      workspaceRoot: paths.workspace,
    };
    const { instanceId, model, options } = setup.selection;
    const modelSelection = {
      instanceId,
      model,
      ...(options.length && { options }),
    };
    const metered = work.profile.gateway !== null;
    const launch = async () => {
      this.#open(this.#threadId, null, metered);
      await client.call("orchestration.launchThread", {
        commandId: randomUUID(),
        threadId: this.#threadId,
        projectId,
        title: work.job.title.slice(0, 200) || work.job.name,
        modelSelection,
        runtimeMode: work.profile.runtimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: {
          text: [prompt, told(setup.briefing)].filter(Boolean).join("\n\n"),
          attachments: await this.#attach(
            this.#threadId,
            randomUUID(),
            pictures,
          ),
        },
      });
      this.#read(this.#threadId);
    };
    const lost = () =>
      this.emit("error", {
        message:
          "The earlier conversation did not open. The agent starts from this log.",
      });
    if (!resumed) {
      if (kept) lost();
      await client.post("/api/projects/mutate", {
        type: "project.create",
        ...project,
      });
      await launch();
      this.#watch();
      this.#about = about;
      return;
    }
    const afresh = async () => {
      lost();
      this.#left = this.#threadId;
      this.#threads.delete(this.#threadId);
      this.#threadId = randomUUID();
      this.#about = { ...about, thread: this.#threadId };
      await launch();
    };
    this.#resuming = true;
    this.#open(this.#threadId, null, metered, true);
    this.#follow();
    try {
      await client.post("/api/projects/mutate", {
        type: "project.update",
        ...project,
      });
      await this.#command(this.#threadId, {
        type: "thread.runtime-mode.set",
        commandId: randomUUID(),
        runtimeMode: work.profile.runtimeMode,
      });
      for (
        const until = performance.now() + 30_000;
        !this.#known || !this.#lead.ready;
      ) {
        signal.throwIfAborted();
        if (performance.now() > until)
          throw new Error("The earlier conversation did not open.");
        await sleep(50);
      }
      // That there is a turn says nothing: the engine is still taking stock of those that never began.
      if (!this.#lead.begun)
        throw new Error("The agent never heard of the session.");
      this.#resuming = false;
      this.#afresh = { until: performance.now() + RESUMED_MS, start: afresh };
      await this.message(
        [kept.prompt, told(setup.briefing)].filter(Boolean).join("\n\n"),
        `lictory:${work.attemptId}:start`,
        { modelSelection },
        undefined,
        kept.pictures,
      );
      this.#about = about;
    } catch {
      signal.throwIfAborted();
      this.#resuming = false;
      this.#afresh = null;
      await afresh();
    }
  }

  /**
   * The agents' conversations as they are now, for a later attempt to go on with. Null: nothing is new.
   * Empty: they are too large, and what was kept before them is out of date.
   * `hurry` aborts when there is no more time for them: the files come after.
   */
  async sessions(hurry?: AbortSignal): Promise<Buffer | null> {
    if (!this.#about || !this.#news) return null;
    this.#news = false;
    try {
      return (
        (await packSession(this.#sandbox, this.#about, hurry)) ??
        Buffer.alloc(0)
      );
    } catch (error) {
      this.#news = true;
      throw error;
    }
  }

  /** Probe the engine itself. A tool or model can be quiet for a long time. */
  async alive(patience = 3000) {
    return fetch(`${this.#url}/.well-known/t3/environment`, {
      signal: AbortSignal.timeout(patience),
    }).then(
      async (res) => {
        void res.body?.cancel().catch(() => undefined);
        return res.ok;
      },
      () => false,
    );
  }

  /** Which conversations it keeps. */
  get about(): About | null {
    return this.#about;
  }
  /** Reads the conversations of a killed run. No agent starts. */
  takeUp(about: About | null): void {
    this.#about = about;
    this.#news = true;
  }

  /** What `sessions` gave was not kept: it gives them again. */
  unkept(): void {
    this.#news = true;
  }

  async #ready(signal: AbortSignal) {
    const until = performance.now() + READY_MS;
    let exit: Exit | null = null;
    void this.#sandbox.ended.then((e) => (exit = e));
    while (performance.now() < until) {
      signal.throwIfAborted();
      if (exit) throw ended(exit, this.#sandbox.output());
      if (await this.alive()) return;
      await sleep(150);
    }
    throw new Error(`The agent did not start in ${READY_MS / 1000} s.`, {
      cause: new Error(said(this.#sandbox.output())),
    });
  }

  async #connect() {
    const client = new EngineClient(this.#url, this.#token);
    await client.connect();
    client.onClose = (broken) => {
      if (!broken) void this.#reconnect();
      else if (!this.#stopped) this.onLost(broken);
    };
    this.#client = client;
  }
  #follow() {
    for (const { id } of this.#threads.values()) this.#read(id);
    this.#watch();
  }
  #watch() {
    this.#subscribe("orchestration.subscribeShell", {}, (item) => {
      const said = item as ShellItem;
      if (said.kind === "thread.updated") this.#meet(said.thread);
      else if (said.kind === "thread.patched") {
        const shell = this.#threads.get(said.threadId)?.shell;
        if (shell) this.#meet({ ...shell, ...said.patch });
      } else if (said.kind === "snapshot")
        for (const shell of [
          ...said.snapshot.threads,
          ...(said.snapshot.archivedThreads ?? []),
        ])
          this.#meet(shell, this.#resuming && !this.#known);
      if (said.kind === "snapshot") this.#known = true;
    });
  }
  /** A subagent or helper began: its log is the job's, too. */
  #meet(shell: ThreadShell, past = false) {
    if (shell.id === this.#left) return;
    const known = this.#threads.get(shell.id);
    if (known) {
      known.shell = shell;
      this.#members?.update(known, this.#threadId);
      return;
    }
    const helper = this.#helpers.get(shell.providerInstanceId);
    const metered = helper?.metered ?? this.#first?.metered ?? true;
    this.#open(shell.id, shell, metered, past);
    this.#read(shell.id);
  }
  #read(threadId: string) {
    // Every subscription starts with the whole thread, and the transcript knows what it wrote already.
    const thread = this.#threads.get(threadId)!;
    this.#subscribe("orchestration.subscribeThread", { threadId }, (item) => {
      if (!this.#threads.has(threadId)) return;
      this.#members?.observe(thread, item as StreamItem);
      thread.transcript.read(item as StreamItem);
    });
  }
  #subscribe(tag: string, input: object, read: (item: unknown) => void) {
    this.#client!.call(tag, input, read).catch((error: Error) => {
      // A lost connection is taken up again by `onClose`.
      if (!this.#stopped && error instanceof EngineRefused) this.onLost(error);
    });
  }
  async #reconnect() {
    for (let tries = 0; tries < 20 && !this.#stopped; tries++) {
      try {
        await this.#connect();
        return this.#follow();
      } catch {
        await sleep(Math.min(3000, 200 * 2 ** tries));
      }
    }
    if (!this.#stopped)
      this.onLost(new Error("The connection to the engine was lost."));
  }

  /** The turn of any of the job's agents. */
  get #active(): boolean {
    return this.#transcripts.some((t) => t.activeRun !== null);
  }
  /** Looks whether the job's turn ended. The engine starts a queued turn a moment after the one before. */
  #look() {
    if (!this.#first || this.#resuming) return;
    const { lastRun } = this.#lead;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#stopped) return;
    for (const [id, pending] of this.#expecting) {
      const ordinal = this.#threads.get(id)?.transcript.lastRun?.ordinal ?? 0;
      if (ordinal > pending.after || pending.until <= performance.now())
        this.#expecting.delete(id);
    }
    if (this.#active || !lastRun) {
      this.#idleSince = 0;
      this.#leftovers = null;
      if (this.#idle && this.#active) {
        this.#idle = false;
        this.onWorking();
      }
      return;
    }
    if (this.#idle) return;
    this.#idleSince ||= performance.now();
    const until = Math.max(
      this.#idleSince + SETTLE_MS,
      ...[...this.#expecting.values()].map(({ until }) => until),
    );
    this.#timer = setTimeout(
      () => void this.#settle(),
      Math.max(0, until - performance.now()),
    );
  }
  async #settle() {
    await this.written();
    const { lastRun, lastError } = this.#lead;
    if (this.#active || !lastRun || this.#stopped || this.#idle) return;
    // An interrupted agent's leftovers wake nobody up.
    if (
      lastRun.status === "completed" &&
      !this.#cut &&
      (await this.#leftRunning())
    ) {
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.#settle(), LEFTOVERS_MS);
      return;
    }
    if (this.#active || this.#stopped || this.#idle) return;
    const afresh = this.#afresh;
    this.#afresh = null;
    if (
      lastRun.status === "failed" &&
      !this.#cut &&
      afresh &&
      performance.now() < afresh.until
    )
      return void (await afresh
        .start()
        .catch((error) => this.onLost(error as Error)));
    this.#members?.flush();
    this.#idle = true;
    this.#leftovers = null;
    const { status } = lastRun;
    this.onIdle(
      status === "completed"
        ? { outcome: "completed", error: null }
        : status === "failed"
          ? {
              outcome: "failed",
              error: lastError ?? "The agent's turn failed.",
            }
          : { outcome: "interrupted", error: null },
    );
  }
  /**
   * Whether something is still at work that will wake the agent. The engine's own rule: subagents, and
   * whatever the agent said it waits for. It cannot tell a test suite from a development server when
   * the agent said nothing, so then what they do decides.
   */
  async #leftRunning(): Promise<boolean> {
    const tasks = this.#transcripts.flatMap((t) => t.background);
    if (!tasks.length) return false;
    if (
      tasks.some(
        (t) =>
          t.awaited === true ||
          t.kind === "subagent" ||
          t.kind === "background_task",
      )
    )
      return true;
    const left = (this.#leftovers ??= {
      since: performance.now(),
      watch: busy(this.#sandbox),
    });
    if (performance.now() - left.since > MAX_LEFTOVERS_MS) return false;
    return left.watch(tasks.every((t) => t.kind === "monitor"));
  }

  #command(threadId: string, command: Record<string, unknown>) {
    return this.#retry(() =>
      this.#client!.call("orchestration.dispatchCommand", {
        threadId,
        ...command,
      }),
    );
  }
  /** Command ids make a repeat harmless, so only the engine's own refusal is final. */
  async #retry<T>(call: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      try {
        return await call();
      } catch (error) {
        if (error instanceof EngineRefused || this.#stopped || tries >= 8)
          throw error;
        await sleep(300 * (tries + 1));
      }
    }
  }

  /** Pictures as the engine names them. Without them the text still says where the files are. */
  async #attach(threadId: string, messageId: string, pictures: Picture[]) {
    if (!pictures.length) return [];
    try {
      const { attachments } = (await this.#client!.call(
        "assets.persistChatAttachments",
        {
          threadId,
          messageId,
          attachments: pictures.map(({ name, type, content }) => ({
            type: "image",
            name,
            mimeType: type,
            sizeBytes: content.length,
            dataUrl: `data:${type};base64,${content.toString("base64")}`,
          })),
        },
      )) as { attachments: unknown[] };
      return attachments;
    } catch (error) {
      if (!(error instanceof EngineRefused)) throw error;
      return [];
    }
  }

  /** Reaches a working agent in its turn when the harness can, and starts the next turn otherwise. */
  async message(
    text: string,
    id: string = randomUUID(),
    more: object = {},
    memberId?: string,
    pictures: Picture[] = [],
  ): Promise<void> {
    const thread = this.#threads.get(memberId ?? this.#threadId);
    if (
      !thread ||
      (memberId && !this.#members?.describe(thread, this.#threadId).canMessage)
    )
      throw new Error(
        "This agent cannot receive messages. Choose a current crew member.",
      );
    if (thread.id === this.#threadId) this.#cut = false;
    const { activeRun, lastRun } = thread.transcript;
    if (!activeRun)
      this.#expecting.set(thread.id, {
        after: lastRun?.ordinal ?? 0,
        until: performance.now() + 15_000,
      });
    const messageId = `${id}:message`;
    const attachments = await this.#attach(thread.id, messageId, pictures);
    await this.#command(thread.id, {
      type: "message.dispatch",
      commandId: id,
      messageId,
      text,
      attachments,
      dispatchMode:
        memberId && activeRun?.status === "running" && thread.steer
          ? { type: "steer_active", targetRunId: activeRun.id }
          : { type: "queue_after_active" },
      deliveryIntent: "auto",
      createdBy: "user",
      // Only what comes from a client lets go of messages the engine held back.
      creationSource: "web",
      ...more,
    });
    if (this.#idle) {
      this.#idle = false;
      this.#idleSince = 0;
      this.onWorking();
    }
    this.#look();
  }

  async stopMember(memberId: string, commandId: string) {
    if (this.isLead(memberId)) this.#cut = true;
    const native = this.#members?.native(memberId);
    if (native)
      return this.#command(native.threadId, {
        type: "subagent.stop",
        commandId,
        runId: native.runId,
        subagentId: native.id,
      });
    const thread = this.#threads.get(memberId);
    if (!thread || !this.#members?.describe(thread, this.#threadId).canStop)
      throw new Error("This agent cannot be stopped separately now.");
    return this.#command(thread.id, {
      type: "thread.stop",
      commandId,
      stopDelegatedTasks: false,
    });
  }

  /** Ends the turn that runs. True when nothing is left to interrupt. */
  async interrupt(): Promise<boolean> {
    this.#cut = true;
    await Promise.all(
      [...this.#threads.values()].map(async ({ id, transcript }) => {
        const run = transcript.activeRun;
        if (run)
          await this.#command(id, {
            type: "run.interrupt",
            commandId: randomUUID(),
            runId: run.id,
          });
      }),
    );
    this.#look();
    return this.#idle;
  }

  async answer(input: Answer, id: string = randomUUID()): Promise<void> {
    let asked: { thread: Thread; open: OpenRequest } | null = null;
    for (const thread of this.#threads.values()) {
      const open = thread.transcript.request(input.requestId);
      if (open) asked = { thread, open };
    }
    // Answered elsewhere, or the turn it belonged to is over.
    if (!asked) return;
    const { thread, open } = asked;
    const respond = async (body: Record<string, unknown>) => {
      thread.transcript.answered(open.engineId, input.decision === "approve");
      try {
        await this.#command(thread.id, {
          type: "runtime-request.respond",
          commandId: id,
          requestId: open.engineId,
          ...body,
        });
      } catch (error) {
        thread.transcript.unanswered(open.engineId);
        throw error;
      }
    };
    if (open.kind === "permission") {
      const [chosen] = input.optionIds;
      const decision =
        chosen && open.options.has(chosen)
          ? chosen
          : input.decision === "deny"
            ? "decline"
            : "accept";
      // Never more than the person said, whatever the option is called.
      const denied = decision === "decline" || decision === "cancel";
      await respond({
        decision: input.decision === "deny" && !denied ? "decline" : decision,
        ...(input.text?.trim() && { feedback: input.text }),
      });
      return;
    }
    const { question, all, engineId } = open;
    const answers = this.#answers.get(engineId) ?? {};
    answers[question.id] = answerTo(question, input);
    this.#answers.set(engineId, answers);
    if (all.some((q) => !Object.hasOwn(answers, q.id))) return;
    await respond({ answers });
    this.#answers.delete(engineId);
  }

  /** Ends the agent. What it wrote stays in the sandbox. */
  async stop(): Promise<void> {
    this.#members?.flush();
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#client?.close();
    await this.#sandbox.stop();
  }
}
