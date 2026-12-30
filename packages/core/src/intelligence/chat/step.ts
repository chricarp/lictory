import { eq } from "drizzle-orm";
import { workModel } from "@lictory/core/ai/work-model";
import { user } from "@lictory/core/db/schema";
import {
  convertToModelMessages,
  isStepCount,
  readUIMessageStream,
  streamText,
  toUIMessageStream,
  type LanguageModel,
} from "ai";
import {
  CapabilityError,
  type CapabilityContext,
} from "@lictory/core/capabilities/core";
import type { Directory } from "@lictory/core/contracts/protocol";
import {
  assistantTools,
  systemPrompt,
} from "@lictory/core/intelligence/chat/assistant";
import {
  contextPrompt,
  type ChatMessage,
} from "@lictory/core/intelligence/chat/shared";
import type { ChatOwner } from "@lictory/core/intelligence/chat/runs";
import {
  continuedBy,
  replayableMessages,
} from "@lictory/core/intelligence/chat/replay";
import {
  providerFingerprint,
  providerOptions,
  type AiProviderConfig,
} from "@lictory/core/ai/provider";
import {
  readerOf,
  withholdHiddenProjects,
} from "@lictory/core/intelligence/chat/hidden";
import {
  verifyPageContexts,
  withholdUnreadablePages,
} from "@lictory/core/intelligence/chat/context";
import { isLocale, tr } from "@lictory/core/i18n/text";

export type ChatGenerator = (input: {
  messages: ChatMessage[];
  roster: Directory;
  owner: ChatOwner;
  ctx: CapabilityContext;
  signal: AbortSignal;
}) => AsyncIterable<ChatMessage>;

// One model step only. Tool requests become durable before the worker runs
// them; the model SDK never executes mutations inside a streaming callback.
// A substituted model (tests) answers like OpenAI at its default endpoint.
const substituted = {
  provider: "openai",
  baseURL: "https://api.openai.com/v1",
} as const;

export function chatGenerator(
  source?: () =>
    | LanguageModel
    | { model: LanguageModel; config: AiProviderConfig }
    | Promise<
        LanguageModel | { model: LanguageModel; config: AiProviderConfig }
      >,
): ChatGenerator {
  return async function* ({ messages, roster, owner, ctx, signal }) {
    const resolved = source
      ? await source()
      : await workModel({
          db: ctx.db,
          organizationId: owner.organizationId,
          requestedById: owner.userId,
          purpose: "litto",
        });
    // Every SDK model declares its specification version; a configured pair
    // does not (SDK models may have a `config` of their own).
    const { model, config } =
      typeof resolved === "object" && !("specificationVersion" in resolved)
        ? resolved
        : { model: resolved, config: substituted };
    const fingerprint = providerFingerprint(config);
    const tools = assistantTools(ctx, owner.organizationId);
    for (const tool of Object.values(tools)) {
      delete tool.execute;
      delete tool.needsApproval;
    }
    const me = roster.members.find((m) => m.id === owner.userId);
    const [account] = await ctx.db
      .select({ locale: user.locale })
      .from(user)
      .where(eq(user.id, owner.userId));
    const message = messages.at(-1)!;
    const actor = {
      organizationId: owner.organizationId,
      userId: owner.userId,
    };
    // What the person lost is not said again: a project they left, then a
    // page. Both are checked with their access now, every turn.
    const theirs = await withholdHiddenProjects(
      ctx.db,
      actor,
      messages,
      "model",
    );
    const pages = await verifyPageContexts(ctx.db, actor, theirs.messages);
    const sent = replayableMessages(
      await withholdUnreadablePages(ctx.db, actor, theirs.messages, pages),
      fingerprint,
    );
    // The UI message stream reports a failed model call only as text; keep
    // the provider's own error so the run can say what went wrong.
    let failure: unknown;
    const result = streamText({
      model,
      tools,
      stopWhen: isStepCount(1),
      maxRetries: 1,
      system: systemPrompt({
        roster,
        organizationId: owner.organizationId,
        user: {
          id: owner.userId,
          name: me?.name ?? "this person",
          locale: isLocale(account?.locale) ? account.locale : null,
        },
        now: new Date(),
      }),
      messages: await convertToModelMessages<ChatMessage>(sent, {
        tools,
        ignoreIncompleteToolCalls: true,
        convertDataPart: (p) =>
          p.type === "data-context"
            ? { type: "text", text: contextPrompt(p.data, pages) }
            : undefined,
      }),
      abortSignal: signal,
      providerOptions,
      onError: ({ error }) => {
        failure = error;
      },
    });
    const continued = continuedBy(structuredClone(message), fingerprint);
    continued.metadata = {
      ...continued.metadata,
      reader: readerOf(
        message,
        // Those open to everyone too: one may be limited to its members later.
        roster.projects.map((p) => p.id),
        theirs.without,
      ),
    };
    const stream = toUIMessageStream({
      stream: result.stream,
      tools,
      sendReasoning: true,
      generateMessageId: () => message.id,
    });
    try {
      for await (const updated of readUIMessageStream<ChatMessage>({
        // The steps generated now come from this provider.
        message: continued,
        stream,
        terminateOnError: true,
      }))
        yield updated;
    } catch (error) {
      throw failure ?? error;
    }
    const reason = await result.finishReason;
    if (["length", "content-filter", "error"].includes(reason))
      throw new CapabilityError(
        "unavailable",
        tr(
          "Litto's answer was cut short by the AI provider. Your completed steps are saved; retry to continue.",
        ),
      );
  };
}
