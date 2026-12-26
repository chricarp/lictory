import { z } from "zod";

// An agent joins a coding tool, a model, where its calls go and what it may do alone.

/** A subscription. Each machine signs in to it by itself, with the vendor's own program. */
export type Plan = {
  label: string;
  /** False: it is one person's, never a company credential. */
  shared: boolean;
  /** Where the vendor says what it may be used for. docs/security.md quotes what matters here. */
  terms: string;
  /** Where the link that the program prints leads. */
  page: readonly string[];
  /** What the program reaches to sign in, renew and look. */
  hosts: readonly string[];
};
/** What a vendor makes for automation. Lictory keeps it, and every machine can use it. */
export type ToolToken = { label: string; variable: string; shared: boolean };
export const codingTools = {
  claude: {
    label: "Claude Code",
    driver: "claudeAgent",
    wires: ["anthropic-messages"],
    plan: {
      label: "Claude plan",
      shared: false,
      terms: "https://code.claude.com/docs/en/legal-and-compliance",
      page: ["claude.ai", "claude.com", "platform.claude.com"],
      hosts: [
        "claude.ai",
        "claude.com",
        "platform.claude.com",
        "api.anthropic.com",
      ],
    },
    token: null,
  },
  codex: {
    label: "Codex",
    driver: "codex",
    wires: ["openai-responses"],
    plan: {
      label: "ChatGPT plan",
      shared: true,
      terms: "https://learn.chatgpt.com/docs/auth/ci-cd-auth",
      page: ["auth.openai.com", "chatgpt.com"],
      hosts: ["auth.openai.com", "chatgpt.com", "api.openai.com"],
    },
    token: {
      label: "Codex access token",
      variable: "CODEX_ACCESS_TOKEN",
      shared: true,
    },
  },
  copilot: {
    label: "GitHub Copilot",
    driver: "acpRegistry",
    wires: ["openai-chat", "openai-responses", "anthropic-messages"],
    // GitHub gives Copilot to personal accounts only.
    plan: {
      label: "Copilot plan",
      shared: false,
      terms:
        "https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features",
      page: ["github.com"],
      hosts: ["github.com", "api.github.com", "*.githubcopilot.com"],
    },
    token: {
      label: "Copilot token",
      variable: "COPILOT_GITHUB_TOKEN",
      shared: false,
    },
  },
  opencode: {
    label: "OpenCode",
    driver: "opencode",
    wires: ["openai-chat", "openai-responses", "anthropic-messages"],
    plan: null,
    token: {
      label: "OpenCode key",
      variable: "OPENCODE_API_KEY",
      shared: true,
    },
  },
  pi: {
    label: "Pi",
    driver: "pi",
    wires: ["openai-chat", "openai-responses", "anthropic-messages"],
    plan: null,
    token: null,
  },
} as const satisfies Record<
  string,
  {
    label: string;
    driver: string;
    wires: readonly ModelWire[];
    /** For a connection with the provider `plan`. */
    plan: Plan | null;
    /** For one with the provider `tool-token`. */
    token: ToolToken | null;
  }
>;
export type CodingTool = keyof typeof codingTools;
export const codingToolIds = Object.keys(codingTools) as [
  CodingTool,
  ...CodingTool[],
];
export const codingTool = z.enum(codingToolIds);
/** `values: null` is on or off. Which values a model accepts is the coding tool's to say; these are the usual ones. */
export type CodingToolOption = {
  id: string;
  label: string;
  values: readonly string[] | null;
};
/** Null: the agent names its options itself when it starts, so any are accepted. */
export const codingToolOptions: Record<
  CodingTool,
  readonly CodingToolOption[] | null
> = {
  claude: [
    {
      id: "effort",
      label: "Reasoning",
      values: ["low", "medium", "high", "xhigh", "max"],
    },
    { id: "fastMode", label: "Fast mode", values: null },
  ],
  codex: [
    {
      id: "reasoningEffort",
      label: "Reasoning",
      values: ["minimal", "low", "medium", "high", "xhigh"],
    },
    { id: "serviceTier", label: "Service tier", values: ["default", "fast"] },
  ],
  copilot: null,
  opencode: [
    {
      id: "variant",
      label: "Reasoning",
      values: ["low", "medium", "high", "xhigh"],
    },
    { id: "agent", label: "Mode", values: ["build", "plan"] },
  ],
  pi: [
    {
      id: "thinking",
      label: "Thinking",
      values: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
    },
  ],
};

export const modelWires = [
  "openai-chat",
  "openai-responses",
  "anthropic-messages",
] as const;
export type ModelWire = (typeof modelWires)[number];

export const modelProviders = [
  "anthropic",
  "openai",
  "google",
  "azure",
  "bedrock",
  "vertex",
  "openrouter",
  "self-hosted",
  "plan",
  "tool-token",
] as const;
export type ModelProvider = (typeof modelProviders)[number];
/** The coding tool signs in by itself, past the gateway: Lictory sees no call, no model and no price. */
export const pastGateway = (provider: ModelProvider) =>
  provider === "plan" || provider === "tool-token";

type ProviderFacts = {
  label: string;
  /** What the provider's own endpoint speaks. */
  wires: readonly ModelWire[];
  /** Used when the connection names none. Null: the connection must. */
  baseUrl: string | null;
  baseUrlHint: string | null;
  secret: "required" | "optional" | "none";
  secretHint: string;
};
export const providerFacts: Record<ModelProvider, ProviderFacts> = {
  anthropic: {
    label: "Anthropic",
    wires: ["anthropic-messages"],
    baseUrl: "https://api.anthropic.com",
    baseUrlHint: null,
    secret: "required",
    secretHint: "API key",
  },
  openai: {
    label: "OpenAI",
    wires: ["openai-responses", "openai-chat"],
    baseUrl: "https://api.openai.com/v1",
    baseUrlHint: null,
    secret: "required",
    secretHint: "Project API key",
  },
  plan: {
    label: "Plan",
    wires: [],
    baseUrl: null,
    baseUrlHint: null,
    secret: "none",
    secretHint: "",
  },
  "tool-token": {
    label: "Token of a coding tool",
    wires: [],
    baseUrl: null,
    baseUrlHint: null,
    secret: "required",
    secretHint: "Token",
  },
  google: {
    label: "Google Gemini",
    wires: ["openai-chat"],
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    baseUrlHint: null,
    secret: "required",
    secretHint: "Gemini API key",
  },
  openrouter: {
    label: "OpenRouter",
    wires: ["openai-chat", "openai-responses", "anthropic-messages"],
    baseUrl: "https://openrouter.ai/api/v1",
    baseUrlHint: null,
    secret: "required",
    secretHint: "API key",
  },
  "self-hosted": {
    label: "Your own server",
    wires: ["openai-chat", "openai-responses", "anthropic-messages"],
    baseUrl: null,
    baseUrlHint: "http://<host>:8000/v1",
    secret: "optional",
    secretHint: "API key, if the server asks for one",
  },
  azure: {
    label: "Azure",
    wires: ["openai-responses", "openai-chat", "anthropic-messages"],
    baseUrl: null,
    baseUrlHint: "https://<resource>.services.ai.azure.com",
    secret: "required",
    secretHint: "Resource key",
  },
  bedrock: {
    label: "Amazon Bedrock",
    wires: ["anthropic-messages", "openai-responses", "openai-chat"],
    baseUrl: null,
    baseUrlHint: "https://bedrock-mantle.<region>.api.aws",
    secret: "required",
    secretHint: "Bedrock API key",
  },
  vertex: {
    label: "Google Vertex AI",
    wires: ["openai-chat"],
    baseUrl: null,
    baseUrlHint:
      "https://aiplatform.googleapis.com/v1/projects/<project>/locations/<location>/endpoints/openapi",
    secret: "required",
    secretHint: "Service account key (JSON)",
  },
};

const microUsd = z.number().int().nonnegative().max(1e10);
/** Micro-dollars per million tokens. Absent means unknown, which is never shown as zero. */
export const modelPrice = z.object({
  input: microUsd,
  /** Absent: cached input counts as input. */
  cachedInput: microUsd.optional(),
  /** Absent: 1.25 times the input price. */
  cacheWrite: microUsd.optional(),
  output: microUsd,
  /** What a whole call costs when its input is longer than `above` tokens. */
  longContext: z
    .object({
      above: z.number().int().positive(),
      input: microUsd,
      cachedInput: microUsd.optional(),
      output: microUsd,
    })
    .optional(),
});
export type ModelPrice = z.infer<typeof modelPrice>;

export const modelEntry = z.object({
  id: z.string().min(1).max(200),
  label: z.string().max(120).optional(),
  /** Entered by a person or named by the provider. Absent: the vendor's list price, if there is one. */
  price: modelPrice.optional(),
});
export type ModelEntry = z.infer<typeof modelEntry>;

/**
 * `full-access`: works on its own; its container is the limit. `auto-accept-edits`: asks a person
 * before it runs a command. Questions of the agent reach a person either way.
 */
export const runtimeModes = ["full-access", "auto-accept-edits"] as const;
export type RuntimeMode = (typeof runtimeModes)[number];

/** Coding tool options by the engine's option id, such as `effort`. */
export const toolOptions = z.record(
  z.string().max(80),
  z.union([z.string().max(200), z.boolean()]),
);
