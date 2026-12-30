import { sourceText, msg, tr } from "@lictory/core/i18n/text";

// The machine protocol runs on machines without Lictory's catalogs, so its
// names and rules are English there. Those that settings show are marked here.
const texts = new Map(
  [
    // Providers, plans and their keys (profiles.ts).
    msg("Your own server"),
    msg("Plan"),
    msg("Claude plan"),
    msg("ChatGPT plan"),
    msg("Copilot plan"),
    msg("API key"),
    msg("Project API key"),
    msg("Gemini API key"),
    msg("API key, if the server asks for one"),
    msg("Resource key"),
    msg("Bedrock API key"),
    msg("Service account key (JSON)"),
    // What a project's environment accepts (environment.ts, network.ts).
    msg("Use capitals, digits and underscores, such as NPM_TOKEN."),
    msg("Lictory or the system uses this name. Choose another."),
    msg("Lictory sets this name itself. Choose another."),
    msg("Use an image name such as registry.example.com/team/image:tag."),
    msg("Name the service's image and port."),
    msg("Use small letters, digits and hyphens."),
    msg("Lictory uses this name. Choose another."),
    msg("Two services answer on the same port."),
    msg("Use at least 8 characters. Shorter ones cannot be hidden in logs."),
    msg(
      "Use a host such as example.com, *.example.com or example.com:8443, or the word registries.",
    ),
  ].map((text) => [sourceText(text), text] as const),
);

export function protocolText(text: string) {
  const known = texts.get(text);
  return known ? tr(known) : text;
}
