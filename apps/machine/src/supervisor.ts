import { startTunnels } from "@lictory/machine/tunnel";
import { setTimeout as sleep } from "node:timers/promises";
import {
  HEARTBEAT_SECONDS,
  LEASE_SECONDS,
  MAX_POLL_SECONDS,
  type Assignment,
  type MachineReport,
} from "@lictory/machine-protocol/protocol";
import { Agents } from "@lictory/machine/agents";
import { assigned } from "@lictory/machine/assigned";
import { Attempt, type AttemptInput } from "@lictory/machine/attempt";
import type { Config } from "@lictory/machine/config";
import { Mirrors } from "@lictory/machine/git";
import { LictoryClient, isLictoryError } from "@lictory/machine/client";
import { Lease } from "@lictory/machine/lease";
import { info, reason, secrets, warn } from "@lictory/machine/log";
import { inspect, report } from "@lictory/machine/machine";
import {
  containerHost,
  ENGINE_IN_IMAGE,
} from "@lictory/machine/sandbox/container";
import { nameOf } from "@lictory/machine/sandbox/agent-volumes";
import { processHost } from "@lictory/machine/sandbox/process";
import type { SandboxHost } from "@lictory/machine/sandbox/sandbox";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { SignIns } from "@lictory/machine/sign-ins";
import { expire, State, type Identity } from "@lictory/machine/state";
import { Installation } from "@lictory/machine/update";
import { NODE } from "@lictory/machine/runtime";

/** Whether this Lictory still knows the machine. One that is away does, unless its address is another. */
async function known(
  url: string,
  { url: joined, credential }: Identity,
  machine: MachineReport,
) {
  try {
    const beat = { machine, attempts: [], refusing: true, lastError: null };
    await new LictoryClient(url, credential).heartbeat(beat, {});
    return true;
  } catch (error) {
    if (isLictoryError(error, "unauthorized")) return false;
    if (url === joined) return true;
    throw error;
  }
}

const forgotten = (error: Error) =>
  new Error(
    `Lictory no longer knows this machine: ${error.message} Add a machine in Lictory and run the installer again with its token.`,
    { cause: error },
  );

/** How many jobs of a killed run are saved at the same time. */
const LANES = 4;
/** How often work that cannot be opened is tried, with Docker in order, before it is given up. */
const TRIES = 3;
/** How long a machine that cannot run jobs waits until it looks again. */
const LOOK_AGAIN_MS = 15_000;
/** Looks until jobs can run here, and tells Lictory why they cannot: silent, it would only count as offline. */
async function untilFit<T>(
  look: () => Promise<T>,
  tell: (error: Error) => Promise<unknown>,
) {
  for (let said = ""; ;)
    try {
      return await look();
    } catch (cause) {
      const message = `Sessions cannot run here: ${reason(cause)}`;
      if (message !== said)
        warn("Sessions cannot run here", { error: reason(cause) });
      said = message;
      const until = performance.now() + LOOK_AGAIN_MS;
      while (performance.now() < until) {
        await tell(new Error(message)).catch((error) => {
          if (isLictoryError(error, "unauthorized")) throw forgotten(error);
        });
        await sleep(Math.min(HEARTBEAT_SECONDS * 1000, LOOK_AGAIN_MS));
      }
    }
}

/** Keeps one machine working: takes jobs while there is room and holds their leases. */
export class Supervisor {
  readonly #config: Config;
  readonly #state: State;
  readonly #lictory: LictoryClient;
  readonly #credential: string;
  readonly #host: SandboxHost;
  readonly #mirrors: Mirrors;
  readonly #found: Pick<MachineReport, "engineVersion" | "harnesses">;
  readonly #attempts = new Map<
    string,
    { attempt: Attempt; done: Promise<void> }
  >();
  /** Aborts when no more work is taken. */
  readonly #drain = new AbortController();
  #accepts = true;
  #leaseMs = LEASE_SECONDS * 1000;
  #lastError: { message: string; at: string } | null = null;
  #freeDisk = Number.POSITIVE_INFINITY;
  #sleeper: AbortController | null = null;
  /** Lictory answered once, so its lease time is known. */
  readonly #met = Promise.withResolvers<void>();
  #stopped = false;
  readonly #installation: Installation | null;
  readonly #agents: Agents | null;
  readonly #signIns: SignIns;
  /** The version this machine is on its way to. */
  #updating: string | null = null;
  /** Running jobs may end, new ones do not start. */
  #waiting = false;
  #worked = false;
  /** A claim is on its way and may bring a job. */
  #starting = false;
  #switchTo: string | null = null;
  /** Attempts in a row that this machine could not run. */
  #setbacks = 0;
  #notBefore = 0;
  /** Whether jobs can run here has to be looked at again. */
  #doubt = false;
  /** What Lictory was told last. */
  #refusing = false;
  /** Attempts whose sandbox could not be removed. */
  readonly #left = new Map<string, Attempt>();
  #weighing = false;
  #full = false;
  #away = false;

  private constructor(input: {
    config: Config;
    state: State;
    identity: Identity;
    host: SandboxHost;
    found: Pick<MachineReport, "engineVersion" | "harnesses">;
    installation: Installation | null;
  }) {
    this.#installation = input.installation;
    if (this.#installation?.failed)
      this.#failed(
        `Version ${this.#installation.failed} did not start here, so the one before runs again. The log says why. Run the installer again to retry.`,
      );
    this.#config = input.config;
    this.#state = input.state;
    this.#credential = input.identity.credential;
    // Whoever notices first: the next heartbeat goes out at once and finds out for all jobs.
    this.#lictory = new LictoryClient(
      input.config.LICTORY_URL,
      input.identity.credential,
      () => {
        if (!this.#away) this.#sleeper?.abort();
      },
    );
    this.#host = input.host;
    this.#mirrors = new Mirrors(input.state.mirrors);
    this.#found = input.found;
    this.#agents = input.host.agents
      ? new Agents({
          store: input.host.agents,
          file: join(input.config.LICTORY_MACHINE_DIR, "agents.json"),
          npmrc: input.config.LICTORY_MACHINE_NPMRC,
          inUse: () =>
            new Set(
              [...this.#attempts.values()].flatMap(({ attempt }) =>
                attempt.agents.map(nameOf),
              ),
            ),
          changed: () => this.#sleeper?.abort(),
        })
      : null;
    this.#signIns = new SignIns({
      dir: input.state.signIns,
      config: input.config,
      host: input.host,
      agent: (tool) => this.#agents?.current(tool) ?? null,
      changed: () => this.#sleeper?.abort(),
    });
  }

  /** Joins Lictory and does no more. The next start goes on from there. */
  static async join(config: Config): Promise<void> {
    const joined = await Supervisor.open(config);
    await joined.#signIns.close();
    await joined.#state.close();
  }

  /** Joins Lictory if this machine has not, and ends what an earlier run left. */
  static async open(config: Config): Promise<Supervisor> {
    const state = new State(config.LICTORY_MACHINE_DIR);
    await state.open();
    try {
      const { LICTORY_MACHINE_INSTALL, LICTORY_MACHINE_TOKEN_FILE } = config;
      const installation = LICTORY_MACHINE_INSTALL
        ? new Installation(LICTORY_MACHINE_INSTALL, config)
        : null;
      await installation?.open();
      let identity = await state.identity();
      const hostFor = (nodeId: string) =>
        config.LICTORY_MACHINE_ISOLATION === "container"
          ? containerHost({ config, nodeId })
          : processHost({
              dir: state.attempts,
              nodeId,
              engine: config.LICTORY_MACHINE_ENGINE,
            });
      const engine: [string, string] =
        config.LICTORY_MACHINE_ISOLATION === "container"
          ? ["node", ENGINE_IN_IMAGE]
          : [NODE, config.LICTORY_MACHINE_ENGINE];
      const host = hostFor(identity?.nodeId ?? "new");
      // Work of jobs that a killed run had here. It is saved once Lictory knows that we are back.
      const begun = (await state.leases())
        .filter((l) => l.begun)
        .map((l) => l.attemptId);
      // Before the one-time token is used, so a machine that cannot work does not spend it.
      const look = async () => {
        if (identity)
          await host
            .sweep(begun)
            .then((n) => n && info("Ended leftovers", { count: n }));
        await host.check();
        return inspect(host, engine);
      };
      const joined = identity?.url === config.LICTORY_URL ? identity : null;
      const beats = joined && new LictoryClient(joined.url, joined.credential);
      if (joined) secrets.add(joined.credential);
      const found =
        beats && !installation?.onTrial
          ? await untilFit(look, async ({ message }) =>
              beats.heartbeat(
                {
                  machine: report(
                    config,
                    joined.found ?? { engineVersion: "unknown", harnesses: [] },
                    await state.freeDiskMb(),
                  ),
                  attempts: [],
                  refusing: true,
                  lastError: {
                    message: message.slice(0, 1000),
                    at: new Date().toISOString(),
                  },
                },
                {},
              ),
            )
          : await look();
      const token =
        config.LICTORY_MACHINE_TOKEN ??
        (LICTORY_MACHINE_TOKEN_FILE &&
          (
            await readFile(LICTORY_MACHINE_TOKEN_FILE, "utf8").catch(() => "")
          ).trim());
      secrets.add(token);
      const machine = report(config, found, await state.freeDiskMb(host));
      let removed = false;
      // The installer ran again: with a token because the machine was removed, or with Lictory's new address.
      if (identity && (token || identity.url !== config.LICTORY_URL)) {
        if (!(await known(config.LICTORY_URL, identity, machine))) {
          identity = null;
          removed = true;
        } else if (identity.url !== config.LICTORY_URL) {
          identity = { ...identity, url: config.LICTORY_URL };
          await state.saveIdentity(identity);
        }
      }
      if (!identity) {
        if (!token)
          throw new Error(
            "This machine is not connected. Add a machine in Lictory and run: lictory-machine connect --url <address> --token <token>",
          );
        const joined = await new LictoryClient(config.LICTORY_URL, null).enroll(
          {
            token,
            name: config.LICTORY_MACHINE_NAME,
            machine,
          },
        );
        identity = {
          url: config.LICTORY_URL,
          nodeId: joined.nodeId,
          credential: joined.credential,
        };
        await state.saveIdentity(identity);
        info("Joined", {
          organization: joined.organization,
          pool: joined.pool,
        });
      }
      await state.saveIdentity({ ...identity, found });
      if (LICTORY_MACHINE_TOKEN_FILE)
        await rm(LICTORY_MACHINE_TOKEN_FILE, { force: true });
      secrets.add(identity.credential);
      if (host.isolation === "process")
        warn(
          "Sessions run as this user without a container. That is for developing Lictory: an agent here can read all this user can.",
        );
      const supervisor = new Supervisor({
        config,
        state,
        identity,
        host: hostFor(identity.nodeId),
        found,
        installation,
      });
      await supervisor.#mirrors.sweep(begun);
      await supervisor.#agents?.open();
      // Who removed the machine ended its sign-ins, too.
      if (removed) await rm(state.signIns, { recursive: true, force: true });
      await supervisor.#signIns.open(begun);
      return supervisor;
    } catch (error) {
      await state.close();
      throw error;
    }
  }

  /** Runs until `drain`. Rejects when Lictory no longer knows this machine. */
  async run(): Promise<void> {
    const { LICTORY_URL, LICTORY_MACHINE_TUNNELS } = this.#config;
    const disconnect = startTunnels(
      LICTORY_MACHINE_TUNNELS.length ? LICTORY_MACHINE_TUNNELS : [LICTORY_URL],
      this.#credential,
      { attempt: (id) => this.attempt(id), signIns: this.#signIns },
    );
    await this.#takeUp();
    const beating = this.#beat();
    beating.catch(() => undefined);
    const taking = Promise.all([this.#returnLeases(), this.#met.promise]).then(
      () => this.#take(),
    );
    taking.catch(() => undefined);
    try {
      await Promise.race([
        beating,
        taking,
        new Promise<void>((done) => {
          if (this.#drain.signal.aborted) done();
          else
            this.#drain.signal.addEventListener("abort", () => done(), {
              once: true,
            });
        }),
      ]);
    } finally {
      this.#drain.abort();
      this.#met.resolve();
      void this.#signIns.close();
      // Even sandbox creation or cleanup may hang. The next start sweeps leftovers and
      // returns outstanding leases. Fence the old attempts before switching versions.
      const finished = taking
        .catch(() => undefined)
        .then(() =>
          Promise.all([...this.#attempts.values()].map((a) => a.done)),
        );
      const limit = new AbortController();
      await Promise.race([
        finished,
        sleep(120_000, undefined, { signal: limit.signal, ref: false }).catch(
          () => undefined,
        ),
      ]);
      limit.abort();
      for (const { attempt } of this.#attempts.values())
        attempt.lease.lose("The machine stopped.");

      await this.#signIns.close();
      this.#sleeper?.abort();
      this.#stopped = true;
      disconnect();
      if (this.#switchTo) await this.#installation!.switch(this.#switchTo);
      await this.#state.close();
    }
  }

  /** Takes the version Lictory offers. Nothing here changes until the new one is ready. */
  async #update(offer: { version: string; sha256: string }) {
    const installation = this.#installation!;
    this.#updating = offer.version;
    try {
      info("Getting a new version", { version: offer.version });
      await installation.fetch(offer, this.#host);
    } catch (error) {
      this.#updating = null;
      this.#failed(`Could not get version ${offer.version}: ${reason(error)}`);
      return warn("Could not update", {
        version: offer.version,
        error: reason(error),
      });
    }
    this.#waiting = true;
    info("Waiting for running sessions", { running: this.#attempts.size });
    const { signal } = this.#drain;
    const until =
      performance.now() +
      this.#config.LICTORY_MACHINE_UPDATE_WAIT_MINUTES * 60_000;
    while (
      (this.#attempts.size || this.#starting) &&
      performance.now() < until &&
      !signal.aborted
    )
      await sleep(250, undefined, { signal }).catch(() => undefined);
    if (signal.aborted) return;
    this.#switchTo = offer.version;
    this.drain("The machine takes a new version.");
  }

  /** Takes nothing new, saves what runs and gives it back. */
  drain(why = "The machine is shutting down."): void {
    if (this.#drain.signal.aborted) return;
    info("Draining", { running: this.#attempts.size });
    this.#drain.abort();
    this.#met.resolve();
    for (const { attempt } of this.#attempts.values()) attempt.release(why);
    // Without Lictory nothing can be saved or given back, and a machine that shuts down does not wait.
    setTimeout(() => {
      for (const { attempt } of this.#attempts.values())
        if (this.#away || !attempt.lease.held)
          attempt.lease.lose("Lictory was away.");
    }, 20_000).unref();
    setTimeout(() => {
      for (const { attempt } of this.#attempts.values())
        attempt.lease.lose("The machine is stopping.");
    }, 90_000).unref();
  }

  attempt(id: string): Attempt | null {
    return this.#attempts.get(id)?.attempt ?? null;
  }

  /**
   * Saves the work that a killed run left, a few jobs at a time, while the machine is in touch already.
   * Each keeps its place until then.
   */
  async #takeUp() {
    const lanes = Array.from({ length: LANES }, () => Promise.resolve());
    const left = (await this.#state.leases()).filter((l) => l.begun);
    if (left.length) info("Saving earlier work", { jobs: left.length });
    for (const [i, { attemptId, leaseToken, begun }] of left.entries()) {
      const turn = lanes[i % LANES]!;
      // Nobody knows whether it is still ours before Lictory said so.
      const lease = new Lease(performance.now() - this.#leaseMs, this.#leaseMs);
      const assignment = { ...begun!.assignment, attemptId, leaseToken };
      try {
        lanes[i % LANES] = this.#begin(assignment, lease, {
          begun: begun!,
          turn,
        });
      } catch (error) {
        // Another version wrote it. That must not keep this machine from starting.
        warn("Work was lost", { attempt: attemptId, error: reason(error) });
        await this.#host.remove(attemptId).catch(() => undefined);
      }
    }
  }

  /** What a killed run still held. Lictory queues those jobs again now instead of when the lease ends. */
  async #returnLeases() {
    for (const { attemptId, leaseToken } of await this.#state.leases()) {
      if (this.#attempts.has(attemptId) || this.#left.has(attemptId)) continue;
      try {
        await this.#lictory
          .attempt(attemptId, leaseToken, this.#drain.signal)
          .release({
            reason: "The machine restarted.",
            cause: "node",
            lastSeq: 0,
          });
      } catch (error) {
        if (this.#drain.signal.aborted) return;
        if (!isLictoryError(error, "lease_lost")) {
          warn("Could not return a session", {
            attempt: attemptId,
            error: reason(error),
          });
          continue;
        }
      }
      await this.#state.dropLease(attemptId);
    }
  }

  #failed(message: string) {
    this.#lastError = {
      message: message.slice(0, 1000),
      at: new Date().toISOString(),
    };
  }

  /** Lictory went away, or is back. Agents stand still meanwhile. */
  #lictoryAway(away: boolean, error?: unknown) {
    if (away === this.#away) return;
    this.#away = away;
    if (away) warn("Lictory does not answer", { error: reason(error) });
    else info("Lictory is back");
    for (const { attempt } of this.#attempts.values()) attempt.freeze(away);
  }

  async #beat() {
    while (!this.#stopped) {
      const sent = performance.now();
      // From before the report is written: what changes while it is on its way goes with the next at once.
      const sleeper = (this.#sleeper = new AbortController());
      try {
        this.#freeDisk = await this.#state.freeDiskMb(this.#host);
        const running = [...this.#attempts.values()].map((a) => a.attempt);
        for (const { problem } of running) if (problem) this.#failed(problem);
        const { unmeasured } = this.#state;
        if (unmeasured && !this.#lastError)
          this.#failed(`Sessions cannot run here: ${unmeasured}`);
        this.#refusing =
          this.#freeDisk < this.#config.LICTORY_MACHINE_MIN_DISK_MB ||
          !!unmeasured ||
          this.#doubt ||
          this.#waiting;
        const answer = await this.#lictory.heartbeat(
          {
            machine: {
              ...report(this.#config, this.#found, this.#freeDisk),
              ...(this.#agents && { agents: this.#agents.report }),
              ...(this.#installation && {
                updates: this.#installation.takesUpdates,
                updating: this.#updating,
                updateFailed: this.#installation.failed,
              }),
            },
            attempts: running.map((a) => ({
              attemptId: a.id,
              leaseToken: a.leaseToken,
            })),
            refusing: this.#refusing,
            signIns: this.#signIns.report,
            lastError:
              this.#lastError ??
              (running.some((a) => a.rescue)
                ? {
                    message: "Saving earlier work.",
                    at: new Date().toISOString(),
                  }
                : null),
          },
          { timeoutMs: Math.max(2000, this.#leaseMs / 6) },
        );
        if (
          !this.#doubt &&
          !unmeasured &&
          this.#freeDisk >= this.#config.LICTORY_MACHINE_MIN_DISK_MB
        )
          this.#lastError = null;
        if (this.#accepts !== answer.acceptsWork)
          info(answer.acceptsWork ? "Taking work" : "Paused by Lictory");
        this.#accepts = answer.acceptsWork;
        this.#leaseMs = (answer.leaseSeconds ?? LEASE_SECONDS) * 1000;
        this.#met.resolve();
        for (const { attemptId, held, park } of answer.attempts) {
          const attempt = this.#attempts.get(attemptId)?.attempt;
          if (held) {
            attempt?.lease.renew(sent, this.#leaseMs);
            if (park) attempt?.parkIfWaiting();
          } else
            attempt?.lease.lose("Lictory gave this attempt to someone else.");
        }
        this.#lictoryAway(false);
        // After the leases: a disk that is full must not cost them.
        if (!this.#worked)
          await this.#installation?.works(this.#host).then(
            () => (this.#worked = true),
            (error) =>
              this.#failed(`Could not finish the update: ${reason(error)}`),
          );
        if (answer.agents)
          void this.#agents?.order(
            answer.agents,
            this.#freeDisk >= this.#config.LICTORY_MACHINE_MIN_DISK_MB,
          );
        if (answer.signedOut) await this.#signIns.forget(answer.signedOut);
        await this.#signIns.tend();
        if (answer.update && !this.#updating && this.#installation)
          void this.#update(answer.update);
      } catch (error) {
        if (isLictoryError(error, "unauthorized")) {
          for (const { attempt } of this.#attempts.values())
            attempt.lease.lose();
          await this.#signIns.clear();
          throw forgotten(error);
        }
        this.#lictoryAway(true, error);
      }
      this.#guardDisk();
      const interval = Math.min(
        this.#away ? 3000 : HEARTBEAT_SECONDS * 1000,
        this.#leaseMs / 6,
      );
      await sleep(
        Math.max(0, interval - (performance.now() - sent)),
        undefined,
        {
          signal: sleeper.signal,
        },
      ).catch(() => undefined);
    }
  }

  /** A full disk breaks every job at once, so the one that takes the most gives way before that. */
  #guardDisk() {
    const limit = this.#config.LICTORY_MACHINE_MIN_DISK_MB;
    const full = this.#freeDisk < limit;
    if (full !== this.#full)
      (full ? warn : info)(
        full ? "Too little disk: taking no work" : "Enough disk again",
        {
          freeMb: this.#freeDisk,
          limitMb: limit,
        },
      );
    this.#full = full;
    if (!full) return;
    this.#failed(
      `Only ${this.#freeDisk} MB of disk are free. The machine takes no work below ${limit} MB.`,
    );
    if (this.#freeDisk >= limit / 2 || this.#weighing) return;
    if (
      this.#host.isolation === "container" &&
      this.#state.volumeMb >= limit / 2
    )
      return;
    this.#weighing = true;
    // Counting takes a while and the next heartbeat does not wait for it.
    void Promise.all(
      [...this.#attempts.values()].map(async ({ attempt }) => ({
        attempt,
        use: await attempt.diskUse(),
      })),
    ).then((all) => {
      this.#weighing = false;
      all
        .toSorted(
          (a, b) => b.use - a.use || b.attempt.startedAt - a.attempt.startedAt,
        )[0]
        ?.attempt.release(
          "The machine ran low on disk space, and this session used the most.",
        );
    });
  }

  /** Waits longer each time. A broken machine is always free, and would take and lose every job there is. */
  #setback() {
    this.#doubt = true;
    this.#notBefore =
      performance.now() + Math.min(300_000, 5000 * 3 ** this.#setbacks++);
  }
  /** Removes what an attempt could not, and looks whether jobs can run here after one that did not. */
  async #fit(): Promise<boolean> {
    if (!this.#doubt && !this.#left.size && !this.#state.unmeasured)
      return true;
    if (performance.now() < this.#notBefore) return false;
    try {
      await this.#host.check();
      if (this.#state.unmeasured) await this.#state.measure(this.#host);
      if (this.#state.unmeasured) throw new Error(this.#state.unmeasured);
      for (const [id, attempt] of this.#left) {
        await attempt.discard(++attempt.tries > TRIES);
        this.#left.delete(id);
        await this.#state.dropLease(id);
      }
      this.#doubt = false;
      return true;
    } catch (error) {
      // No job is at risk by looking, and what was only restarted is soon back.
      this.#doubt = true;
      this.#notBefore = performance.now() + 5000;
      this.#failed(`Sessions cannot run here: ${reason(error)}`);
      warn("Sessions cannot run here", { error: reason(error) });
      return false;
    }
  }

  async #take() {
    const { signal } = this.#drain;
    const minDisk = this.#config.LICTORY_MACHINE_MIN_DISK_MB;
    while (!signal.aborted) {
      const free = this.#config.LICTORY_MACHINE_SLOTS - this.#attempts.size;
      const disk = await this.#state.freeDiskMb();
      if (disk < minDisk && (free > 0 || disk < minDisk / 2)) {
        await expire(this.#state.kept);
        await this.#mirrors.evict(
          async () => (await this.#state.freeDiskMb()) >= minDisk,
        );
      }
      if (
        free <= 0 ||
        !this.#accepts ||
        this.#waiting ||
        (await this.#state.freeDiskMb(this.#host)) < minDisk ||
        !(await this.#fit())
      ) {
        await Promise.race([
          sleep(1000, undefined, { signal }).catch(() => undefined),
          ...[...this.#attempts.values()].map((a) => a.done),
        ]);
        continue;
      }
      // Lictory sends nothing until it hears that this is over.
      if (this.#refusing) this.#sleeper?.abort();
      const sent = performance.now();
      try {
        // Short against the lease, which counts from before the poll.
        const wait = Math.min(
          MAX_POLL_SECONDS,
          Math.floor(this.#leaseMs / 3000),
        );
        this.#starting = true;
        const { assignment } = await this.#lictory.claim(
          { freeSlots: free, wait, shared: true },
          signal,
        );
        if (assignment)
          await this.#start(
            assigned(assignment, this.#config.LICTORY_URL),
            sent,
          );
        this.#starting = false;
      } catch (error) {
        this.#starting = false;
        if (signal.aborted) return;
        if (!isLictoryError(error, "unavailable", "rate_limited")) {
          this.#failed(reason(error));
          warn("Could not take work", { error: reason(error) });
        }
        await sleep(2000 + Math.random() * 1000, undefined, { signal }).catch(
          () => undefined,
        );
      }
    }
  }

  async #start(assignment: Assignment, sent: number) {
    const { attemptId, leaseToken } = assignment;
    // Without it a restart gives the job back later. That is no reason to lose it now.
    await this.#state
      .saveLease({ attemptId, leaseToken })
      .catch((error) =>
        warn("Could not note a lease", { error: reason(error) }),
      );
    // The poll may have waited long, but Lictory granted the lease after it began.
    void this.#begin(assignment, new Lease(sent, this.#leaseMs));
    this.#sleeper?.abort();
  }
  /** Settles when nothing of it runs here any more. */
  #begin(
    assignment: Assignment,
    lease: Lease,
    left?: AttemptInput["left"],
  ): Promise<void> {
    const { attemptId, leaseToken } = assignment;
    const attempt = new Attempt({
      assignment,
      lictory: this.#lictory.attempt(attemptId, leaseToken, lease.signal),
      lease,
      config: this.#config,
      host: this.#host,
      mirrors: this.#mirrors,
      signIns: this.#signIns,
      note: (begun) => this.#state.saveLease({ attemptId, leaseToken, begun }),
      stopping: () => this.#drain.signal.aborted,
      ...(left && { left }),
    });
    const done = attempt.run().finally(async () => {
      if (attempt.problem) this.#failed(attempt.problem);
      if (attempt.worked) this.#setbacks = 0;
      else if (attempt.unfit) this.#setback();
      this.#attempts.delete(attemptId);
      if (!attempt.clean) return void this.#left.set(attemptId, attempt);
      // A local shutdown can fence a lease even though Lictory has yet to hear from us.
      if (
        attempt.returned ||
        (lease.signal.aborted && !this.#drain.signal.aborted)
      )
        await this.#state.dropLease(attemptId).catch(() => undefined);
    });
    this.#attempts.set(attemptId, { attempt, done });
    if (this.#drain.signal.aborted)
      attempt.release("The machine is shutting down.");
    if (this.#away) attempt.freeze(true);
    return done;
  }
}
