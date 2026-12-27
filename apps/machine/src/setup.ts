import {
  projectEnvironment,
  serviceKinds,
} from "@lictory/machine-protocol/environment";
import type { AssignedEnvironment } from "@lictory/machine-protocol/environment";
import type { Service } from "@lictory/machine/sandbox/sandbox";

/** Where a repository describes the container people work on it in. */
export const DEV_CONTAINER = [
  ".devcontainer/devcontainer.json",
  ".devcontainer.json",
];

/**
 * JSON as editors write it, with comments and a comma after the last entry. The text is a
 * repository's, so each pass reads it once: one expression for both takes minutes over `,//////`.
 */
const plainJson = (text: string) =>
  text
    .replace(
      /("(?:[^"\\\n]|\\.)*"?)|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g,
      (_, string?: string) => string ?? " ",
    )
    .replace(
      /("(?:[^"\\\n]|\\.)*"?)|,(?=\s*[}\]])/g,
      (_, string?: string) => string ?? "",
    );

/** The image a dev container names. Null: it is built from a file or made of several, or names none we can use. */
export function devContainerImage(text: string): string | null {
  try {
    const { image } = JSON.parse(plainJson(text)) as { image?: unknown };
    return projectEnvironment.shape.image.safeParse(image).data ?? null;
  } catch {
    return null;
  }
}

export const servicesOf = (environment: AssignedEnvironment): Service[] =>
  environment.services.map((s) => {
    const usual = s.kind === "image" ? null : serviceKinds[s.kind];
    return {
      label: usual?.label ?? s.image!,
      image: s.image ?? usual!.image,
      port: s.port ?? usual!.port,
      environment: { ...usual?.environment, ...s.environment },
      // Each of these images calls its user what Lictory calls the service.
      user: s.image ? null : s.kind,
    };
  });
