import { type AssignedEnvironment } from "@lictory/machine-protocol/environment";
import { serviceVariables } from "@lictory/machine-protocol/service-variables";

/** What a program needs to run and to reach the network. None of it is a secret of the machine. */
const harmless = [
  "PATH",
  "LD_LIBRARY_PATH",
  "LANG",
  "LC_ALL",
  "TZ",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_SYSTEM_CA",
];
export const pick = (
  names: readonly string[],
  from: NodeJS.ProcessEnv = process.env,
) =>
  Object.fromEntries(
    names.flatMap((name) =>
      from[name] === undefined ? [] : [[name, from[name]]],
    ),
  );
export const plainEnvironment = () => pick(harmless);
/** For containers, which have their own programs and certificates. */
export const networkEnvironment = () =>
  pick(harmless.filter((name) => /_proxy$/i.test(name)));

/** A secret's name stays reserved even where its value is not available. */
export function projectVariables(
  { variables, services, secrets }: AssignedEnvironment,
  scope: "setup" | "agent",
  shared: Record<string, string> = {},
) {
  const values = { ...variables };
  for (const { name } of secrets) delete values[name];
  return {
    ...values,
    ...shared,
    ...serviceVariables(services),
    ...Object.fromEntries(
      secrets.filter((s) => s.scope === scope).map((s) => [s.name, s.value]),
    ),
  };
}
