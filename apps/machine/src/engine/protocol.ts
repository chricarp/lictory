// The part of the engine's public orchestration protocol (version 2) this machine uses, as it is on the wire.
export const ORCHESTRATION_PROTOCOL = "2";

export type Run = {
  id: string;
  ordinal: number;
  startedAt?: string | null;
  requestedAt?: string;
  completedAt?: string | null;
  executedModel?: string;
  status:
    | "preparing"
    | "queued"
    | "starting"
    | "running"
    | "waiting"
    | "completed"
    | "interrupted"
    | "failed"
    | "cancelled"
    | "rolled_back";
  /** The engine lost its agent, or was started anew, and keeps this one back until a person writes. */
  queueHeld?: boolean;
};
export type TurnUsage = {
  usageStatus: "complete" | "partial" | "unavailable";
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheCreationTokens?: number;
  otherUsage?: { inputTokens: number; outputTokens: number };
};
export type ProviderTurn = { id: string; turnTokenUsage?: TurnUsage };
export type BackgroundTask = {
  taskId: string;
  kind: "subagent" | "background_task" | "command" | "monitor";
  /** The agent said that it waits for this. */
  awaited?: boolean;
};
export type ProviderThread = {
  id: string;
  pendingBackgroundTasks?: BackgroundTask[];
};
/** One conversation in the engine: the job's own, or one of a subagent or helper. */
export type ThreadShell = {
  id: string;
  title: string;
  providerInstanceId: string;
  creationSource?: string;
  lineage?: {
    parentThreadId: string | null;
    relationshipToParent: string | null;
  };
  worktreePath?: string | null;
  branch?: string | null;
  modelSelection?: { model: string };
  createdAt?: string;
};
export type Subagent = {
  id: string;
  threadId: string;
  runId: string | null;
  childThreadId: string | null;
  origin: "app_owned" | "provider_native";
  driver: string;
  providerInstanceId: string;
  nativeTaskRef?: { strength: string; nativeId: string | null } | null;
  title: string | null;
  prompt: string;
  model: string | null;
  status: string;
  parked?: boolean;
  startedAt: string | null;
  completedAt: string | null;
};
export type ProviderSession = {
  capabilities?: { turns?: { supportsActiveSteering: boolean } };
};
export type ShellItem =
  | {
      kind: "snapshot";
      snapshot: { threads: ThreadShell[]; archivedThreads?: ThreadShell[] };
    }
  | { kind: "thread.updated"; thread: ThreadShell }
  | { kind: "thread.patched"; threadId: string; patch: Partial<ThreadShell> }
  | {
      kind:
        | "synchronized"
        | "cursor"
        | "thread.removed"
        | "project.updated"
        | "project.removed"
        | "snapshot-required";
    };
export type RuntimeRequest = {
  id: string;
  kind: string;
  status: "pending" | "resolved" | "expired" | "cancelled";
};
export type Question = {
  id: string;
  header: string;
  question: string;
  options: { label: string; description: string; value?: string }[];
  multiSelect?: boolean;
};
type Item<Type extends string, Fields> = {
  id: string;
  runId: string | null;
  ordinal: number;
  status:
    | "idle"
    | "pending"
    | "running"
    | "waiting"
    | "completed"
    | "failed"
    | "cancelled"
    | "interrupted";
  title: string | null;
  type: Type;
} & Fields;
export type TurnItem =
  | Item<"assistant_message", { text: string; streaming: boolean }>
  | Item<"reasoning", { text: string; streaming?: boolean }>
  | Item<"proposed_plan", { markdown: string; streaming: boolean }>
  | Item<
      "todo_list",
      {
        steps: { text: string; status: "pending" | "running" | "completed" }[];
        explanation?: string;
      }
    >
  | Item<
      "command_execution",
      {
        input: string;
        output?: string;
        outputOmitted?: boolean;
        exitCode?: number;
      }
    >
  | Item<
      "file_change",
      {
        fileName: string;
        additions?: number;
        deletions?: number;
        operation?: "create" | "edit" | "delete" | "move";
        changes?: { operation: string; path: string; oldPath?: string }[];
        /** Only in a fetched item: the stream leaves it out. */
        diffStr?: string;
      }
    >
  | Item<"file_search", { pattern?: string; results?: unknown[] }>
  | Item<"web_search", { patterns?: string[]; results?: unknown[] }>
  | Item<
      "dynamic_tool",
      {
        toolName: string | null;
        input: unknown;
        output?: unknown;
        outputOmitted?: boolean;
      }
    >
  | Item<
      "approval_request",
      {
        requestId: string;
        requestKind: string;
        prompt?: string;
        reason?: string;
        options?: { decision: string; label: string; warning?: string }[];
      }
    >
  | Item<"user_input_request", { requestId: string; questions: Question[] }>
  | Item<
      "subagent",
      {
        driver: string;
        childThreadId?: string | null;
        providerInstanceId?: string;
        prompt: string;
        result: string | null;
      }
    >
  | Item<"system_notice", { message: string; level?: string }>
  | Item<"error", { failure: { message: string; retryable: boolean | null } }>;

export type Projection = {
  thread?: ThreadShell;
  subagents?: Subagent[];
  providerSessions?: ProviderSession[];
  runs: Run[];
  turnItems: TurnItem[];
  runtimeRequests: RuntimeRequest[];
  providerTurns: ProviderTurn[];
  providerThreads: ProviderThread[];
};
export type StreamItem =
  | { kind: "snapshot"; snapshotSequence: number; projection: Projection }
  | { kind: "synchronized" }
  | {
      kind: "event";
      sequence: number;
      event: { type: string; payload: unknown };
    };
