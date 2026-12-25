import type { SessionAgent } from "@lictory/machine-protocol/events";
import type { Assignment } from "@lictory/machine-protocol/protocol";
import type { Setup } from "@lictory/machine/engine/harness";
import type {
  ProviderSession,
  StreamItem,
  Subagent,
  ThreadShell,
} from "@lictory/machine/engine/protocol";
import type { Transcript } from "@lictory/machine/engine/transcript";

export type Thread = {
  id: string;
  transcript: Transcript;
  metered: boolean;
  shell: ThreadShell | null;
  steer: boolean;
  started: string;
  ended: string | null;
};
const named = (title?: string | null) => (title?.trim() ? title : "Subagent");
const now = () => new Date().toISOString();
const active = (status: string) =>
  ["running", "pending", "starting", "waiting", "preparing", "queued"].includes(
    status,
  );
const nativeStop = (s: Subagent) =>
  !!(
    s.runId &&
    s.driver === "claudeAgent" &&
    s.nativeTaskRef?.strength === "strong" &&
    s.nativeTaskRef.nativeId
  );
export class Members {
  readonly #native = new Map<string, Subagent>();
  readonly #last = new Map<
    string,
    { sent: string; at: number; timer?: NodeJS.Timeout; next?: SessionAgent }
  >();
  constructor(
    private profile: Assignment["profile"],
    private helpers: Setup["helpers"],
    private report: (agent: SessionAgent) => void,
  ) {}
  observe(thread: Thread, item: StreamItem) {
    const child = (s: Subagent) => {
      if (s.origin !== "provider_native") return;
      const id = s.childThreadId ?? s.id;
      this.#native.set(id, s);
      this.#publish(this.#subagent(s, thread.started));
    };
    const provider = (session: ProviderSession) => {
      thread.steer =
        session.capabilities?.turns?.supportsActiveSteering === true;
    };
    if (item.kind === "snapshot") {
      const p = item.projection;
      if (p.thread) thread.shell = p.thread;
      p.providerSessions?.forEach(provider);
      p.subagents?.forEach(child);
    } else if (item.kind === "event") {
      const { type, payload } = item.event;
      if (type === "subagent.updated") child(payload as Subagent);
      if (
        type === "provider-session.updated" ||
        type === "provider-session.attached"
      )
        provider(payload as ProviderSession);
      if (
        [
          "thread.created",
          "thread.metadata-updated",
          "thread.model-selection-updated",
          "thread.provider-switched",
        ].includes(type)
      )
        thread.shell = payload as ThreadShell;
    }
  }
  #subagent(s: Subagent, start: string): SessionAgent {
    const live = active(s.status) || s.parked;
    const helper = this.helpers.get(s.providerInstanceId);
    return {
      id: s.childThreadId ?? s.id,
      parentId: s.threadId,
      name: named(s.title).slice(0, 100),
      kind: "subagent",
      codingTool: helper?.harness ?? this.profile.harness,
      model: s.model ?? helper?.model ?? this.profile.model,
      task: (s.prompt || named(s.title)).split("\n")[0]!.slice(0, 400),
      status: live
        ? s.parked || s.status === "waiting"
          ? "waiting"
          : "working"
        : s.status === "completed"
          ? "done"
          : s.status === "failed"
            ? "failed"
            : "stopped",
      startedAt: s.startedAt ?? start,
      endedAt: live ? null : (s.completedAt ?? null),
      tokens: null,
      isolated: false,
      canMessage: false,
      canStop: !!live && nativeStop(s),
      participantId: helper?.id,
    };
  }
  get nativeWorking() {
    return [...this.#native.values()].some(
      (child) => child.status === "running" || child.status === "pending",
    );
  }
  native(id: string) {
    return this.#native.get(id);
  }
  describe(thread: Thread, lead: string): SessionAgent {
    const { id, shell, transcript } = thread;
    const run = transcript.activeRun ?? transcript.lastRun;
    const helper = this.helpers.get(shell?.providerInstanceId ?? "");
    const disabled = !helper && shell?.providerInstanceId?.startsWith("crew-");
    const native = this.#native.get(id);
    const own = id === lead;
    const running = !!transcript.activeRun;
    const status = disabled
      ? "stopped"
      : transcript.waiting
        ? "waiting"
        : running
          ? "working"
          : run?.status === "completed"
            ? "done"
            : run?.status === "failed"
              ? "failed"
              : "stopped";
    thread.ended = running ? null : (run?.completedAt ?? thread.ended ?? now());
    const usage = transcript.usage;
    const agent: SessionAgent = native
      ? this.#subagent(native, thread.started)
      : {
          id,
          parentId: own ? null : (shell?.lineage?.parentThreadId ?? lead),
          name: (own
            ? (this.profile.name ?? "Lead")
            : (helper?.name ?? named(shell?.title))
          ).slice(0, 100),
          kind: own
            ? "lead"
            : shell?.creationSource === "provider"
              ? "subagent"
              : "crew",
          codingTool: helper?.harness ?? this.profile.harness,
          model:
            run?.executedModel ??
            shell?.modelSelection?.model ??
            helper?.model ??
            this.profile.model,
          task: (shell?.title ?? "").split("\n")[0]!.slice(0, 400),
          status,
          startedAt: shell?.createdAt ?? thread.started,
          endedAt: thread.ended,
          tokens: null,
          isolated: !!shell?.worktreePath,
          canMessage:
            !disabled && (own || shell?.creationSource !== "provider"),
          canStop:
            !disabled &&
            running &&
            (own || shell?.creationSource !== "provider"),
          participantId: helper?.id,
        };
    return usage
      ? {
          ...agent,
          usage,
          tokens:
            usage.inputTokens + usage.cachedInputTokens + usage.outputTokens,
        }
      : agent;
  }
  update(thread: Thread, lead: string) {
    this.#publish(this.describe(thread, lead));
  }
  #publish(data: SessionAgent) {
    const id = data.id;
    const last = this.#last.get(id);
    const sent = JSON.stringify(data);
    if (last?.sent === sent) {
      last.next = undefined;
      return;
    }
    if (last && Date.now() - last.at < 1000) {
      last.next = data;
      last.timer ??= setTimeout(
        () => {
          last.timer = undefined;
          if (last.next) this.#publish(last.next);
        },
        1000 - (Date.now() - last.at),
      );
      return;
    }
    if (last?.timer) clearTimeout(last.timer);
    this.#last.set(id, { sent, at: Date.now() });
    this.report(data);
  }
  reset() {
    for (const last of this.#last.values())
      if (last.timer) clearTimeout(last.timer);
    this.#last.clear();
    for (const child of this.#native.values())
      if (!child.childThreadId) this.#publish(this.#subagent(child, now()));
  }
  flush() {
    for (const [id, last] of this.#last) {
      if (last.timer) clearTimeout(last.timer);
      if (last.next) {
        this.report(last.next);
        this.#last.set(id, { sent: JSON.stringify(last.next), at: Date.now() });
      } else last.timer = undefined;
    }
  }
}
