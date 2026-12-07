import { IntelligenceMark } from "@lictory/ui/intelligence-mark";
import {
  textProviders,
  transcriptionProviderOf,
  type AiProviderKind,
} from "@lictory/core/contracts/ai-provider";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  SettingsBody,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { IntelligenceContextSection } from "@lictory/platform/components/intelligence/context-settings";

// Where content goes, in the organization's terms. The endpoint itself is
// not shown to members. A self-hosted server or a gateway is described as
// such: only the operator knows where it runs.
function destination(
  provider: AiProviderKind,
  customEndpoint: boolean,
): string {
  const spec = textProviders[provider];
  if (spec.hosting === "self-hosted")
    return `A model server run by this installation's operator (${spec.label}).`;
  if (customEndpoint)
    return `${spec.label} models through the operator's gateway or proxy.`;
  return `${spec.label}${spec.noStorageRequest ? ", which is asked not to store requests" : ""}.`;
}

function dictationDestination(
  provider: string | null,
  mode: string | null,
  customEndpoint: boolean,
) {
  if (!provider) return "Not offered on this server.";
  const spec = transcriptionProviderOf(provider);
  if (!spec) return "Offered on this server.";
  if (customEndpoint && spec.hosting === "cloud")
    return `Short clips via this server to ${spec.label}, through the operator's gateway. Not stored.`;
  if (mode === "realtime")
    return `Audio goes from the browser straight to ${spec.label.replace(/ \(live\)$/, "")}. Not stored.`;
  return spec.hosting === "self-hosted"
    ? `Short clips via this server to the operator's speech-to-text server (${spec.label}). Not stored.`
    : `Short clips via this server to ${spec.label}. Not stored.`;
}

export function OrganizationIntelligence() {
  return (
    <>
      <AiPolicySection />
      <IntelligenceContextSection pinned={{ scope: "organization" }} />
    </>
  );
}

// Where the organization's content goes. Instance administrators connect the
// model; every organization of the instance uses it.
function AiPolicySection() {
  const { directory } = useWorkspace();
  const {
    provider,
    model,
    customEndpoint,
    dictationProvider,
    dictationMode,
    dictationCustomEndpoint,
  } = directory.ai;
  const sentTo = provider ? destination(provider, customEndpoint) : null;
  return (
    <SettingsSection
      id="ai"
      icon={<IntelligenceMark />}
      title="Lictory Intelligence"
      description="Where Litto, AI reviews and hosted agents send your content."
      footer="Instance administrators choose the provider and model."
    >
      <SettingsBody className="text-[13px]">
        {/* The facts, as rows instead of prose. */}
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[10rem_1fr]">
          <dt className="text-xs font-semibold text-muted-foreground sm:pt-0.5">
            Data sent
          </dt>
          <dd>
            What a request needs: reviewed items (specifications, open
            discussions, pull request changes), Litto conversations and the
            context that applies to them.
          </dd>
          {sentTo && (
            <>
              <dt className="text-xs font-semibold text-muted-foreground sm:pt-0.5">
                Sent to
              </dt>
              <dd>
                {sentTo}
                {model && (
                  <>
                    {" "}
                    Model <span className="font-mono text-xs">{model}</span>.
                  </>
                )}
              </dd>
            </>
          )}
          <dt className="text-xs font-semibold text-muted-foreground sm:pt-0.5">
            Voice input
          </dt>
          <dd>
            {dictationDestination(
              dictationProvider,
              dictationMode,
              dictationCustomEndpoint,
            )}
          </dd>
        </dl>
      </SettingsBody>
    </SettingsSection>
  );
}
