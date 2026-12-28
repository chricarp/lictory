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
import { tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Where content goes, in the organization's terms. The endpoint itself is
// not shown to members. A self-hosted server or a gateway is described as
// such: only the operator knows where it runs.
function destination(
  provider: AiProviderKind,
  customEndpoint: boolean,
): string {
  const spec = textProviders[provider];
  const name = tr(spec.label);
  if (spec.hosting === "self-hosted")
    return tr("Your own server ({provider}).", { provider: name });
  if (customEndpoint)
    return tr("{provider} models through a gateway or proxy.", {
      provider: name,
    });
  return spec.noStorageRequest
    ? tr("{provider}, which is asked not to store requests.", {
        provider: name,
      })
    : `${name}.`;
}

function dictationDestination(
  provider: string | null,
  mode: string | null,
  customEndpoint: boolean,
) {
  if (!provider) return tr("Not offered on this server.");
  const spec = transcriptionProviderOf(provider);
  if (!spec) return tr("Offered on this server.");
  const name = tr(spec.label);
  if (customEndpoint && spec.hosting === "cloud")
    return tr(
      "Short clips via this server to {provider}, through the operator's gateway. Not stored.",
      { provider: name },
    );
  if (mode === "realtime")
    return tr(
      "Audio goes from the browser straight to {provider}. Not stored.",
      { provider: name.replace(/ \(live\)$/, "") },
    );
  return spec.hosting === "self-hosted"
    ? tr(
        "Short clips via this server to the operator's speech-to-text server ({provider}). Not stored.",
        { provider: name },
      )
    : tr("Short clips via this server to {provider}. Not stored.", {
        provider: name,
      });
}

export function OrganizationIntelligence() {
  return (
    <>
      <AiPolicySection />
      <IntelligenceContextSection pinned={{ scope: "organization" }} />
    </>
  );
}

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
      title={tr("Lictory Intelligence")}
    >
      <SettingsBody className="text-[13px]">
        {/* The facts, as rows instead of prose. */}
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[10rem_1fr]">
          <dt className="text-xs font-semibold text-muted-foreground sm:pt-0.5">
            {tr("Data sent")}
          </dt>
          <dd>
            {tr(
              "What a request needs: reviewed items (specifications, open discussions, pull request changes), Litto conversations and the context that applies to them.",
            )}
          </dd>
          {sentTo && (
            <>
              <dt className="text-xs font-semibold text-muted-foreground sm:pt-0.5">
                {tr("Sent to")}
              </dt>
              <dd>
                {sentTo}
                {model && (
                  <>
                    {" "}
                    {rich("Model {model}.", {
                      model: <span className="font-mono text-xs">{model}</span>,
                    })}
                  </>
                )}
              </dd>
            </>
          )}
          <dt className="text-xs font-semibold text-muted-foreground sm:pt-0.5">
            {tr("Voice input")}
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
