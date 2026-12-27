import type {
  AssignedAgent,
  Assignment,
} from "@lictory/machine-protocol/protocol";

/** What the session's token is called wherever its value would otherwise be. */
const TOKEN = "LICTORY_SESSION_TOKEN";

/**
 * An assignment as it is carried out here. Its paths lead to the address this machine reaches Lictory
 * at, and Lictory's tools stand beside the project's own. Their token becomes one of the session's
 * secrets, so that no log, commit or file of this machine keeps it.
 */
export function assigned(given: Assignment, url: string): Assignment {
  const base = url.replace(/\/+$/, "");
  const at = (address: string) =>
    address.startsWith("/") ? base + address : address;
  const reach = (gateway: AssignedAgent["gateway"]) =>
    gateway && { ...gateway, baseUrl: at(gateway.baseUrl) };
  const { lictory, environment, profile } = given;
  return {
    ...given,
    profile: {
      ...profile,
      gateway: reach(profile.gateway),
      helpers: profile.helpers.map((h) => ({
        ...h,
        gateway: reach(h.gateway),
      })),
    },
    lictory: null,
    environment: !lictory
      ? environment
      : {
          ...environment,
          mcpServers: {
            ...environment.mcpServers,
            lictory: {
              url: at(lictory.mcpUrl),
              headers: { Authorization: `Bearer \${${TOKEN}}` },
            },
          },
          // It checks for itself what the agent may do, so no person is asked first.
          trusted: [...new Set([...environment.trusted, "lictory"])],
          secrets: [
            ...environment.secrets.filter((s) => s.name !== TOKEN),
            { name: TOKEN, value: lictory.token, scope: "agent" },
          ],
        },
  };
}
