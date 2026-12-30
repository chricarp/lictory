import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  canLinkRepository,
  codeAccess,
  requireRepositoryLinker,
} from "@lictory/core/code/access";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { requirePart } from "@lictory/core/domain/parts";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { assertPerson, type AgentScope } from "@lictory/core/factory/authority";
import { signalFactory } from "@lictory/core/factory/signals";
import type { SessionRow } from "@lictory/core/factory/store";
import {
  derivedCredentialsKeyInProduction,
  openBytes,
  sealBytes,
} from "@lictory/core/lib/credentials";
import {
  assignedEnvironment,
  projectEnvironment,
  type projectSecretInput,
  projectSecretName,
  secretsIn,
  type AssignedEnvironment,
  type McpServer,
  type ProjectSecretView,
} from "@lictory/machine-protocol/environment";
import { hostRule } from "@lictory/machine-protocol/network";
import { tr } from "@lictory/core/i18n/text";

// What agents find around a repository when they work for a project
// (docs/internals/factory.md#project-environments). Secret values go in, and
// leave only for the machine of a live attempt.

const SECRET = "project.secret";

// The way out, whom to trust on it, and git: Lictory sets these for every
// session. A variable may not name what leads to the model either, a secret
// may: a product that calls a model has a key of its own.
const reserved =
  /(^|_)PROXY$|^(GIT|SSH|SSL_CERT|CURL_CA|REQUESTS_CA)_|^CARGO_HTTP_CA|^(PIP_CERT|JAVA_TOOL_OPTIONS|NODE_(EXTRA_CA_CERTS|USE_SYSTEM_CA|USE_ENV_PROXY|TLS_REJECT_UNAUTHORIZED))$/;

const why = (
  name: string,
  { error }: { error?: { issues: { code: string; message: string }[] } },
) => (error ? `${name.slice(0, 80)}: ${error.issues[0]!.message}` : null);
const secretNameProblem = (name: string) =>
  reserved.test(name)
    ? tr(
        "Lictory sets {name} itself, for how a session reaches the network and git. Choose another name.",
        { name },
      )
    : why(name, projectSecretName.safeParse(name));
const variableNameProblem = (name: string) =>
  why(
    name,
    projectEnvironment.shape.variables.unwrap().keyType.safeParse(name),
  );

type Settings = z.output<typeof projectEnvironment>;
const { shape } = projectEnvironment;

// What an administrator sends. Whatever is left out stays as it is.
export const environmentInput = z.object({
  allowPersonalMachines: z
    .boolean()
    .optional()
    .describe(
      "Allow setup and agent secrets on personal machines for every repository in this project.",
    ),
  setupCommand: z
    .string()
    .trim()
    .max(4000)
    .nullable()
    .optional()
    .describe(
      "Runs once before the agent begins, such as `npm ci`. With setup secrets it runs on the default branch only.",
    ),
  allowedHosts: z
    .array(hostRule)
    .max(200)
    .nullable()
    .optional()
    .describe(
      "Hosts sessions may reach, inside what the machine allows. Null: whatever the machine allows.",
    ),
  image: shape.image
    .removeDefault()
    .optional()
    .describe(
      "Container image sessions run in. Null: the one the repository's devcontainer.json names, or Lictory's.",
    ),
  services: shape.services
    .removeDefault()
    .optional()
    .describe("Databases and other services sessions reach on localhost."),
  mcpServers: shape.mcpServers.removeDefault().optional(),
  skills: shape.skills.removeDefault().optional(),
  variables: z
    .record(z.string(), z.string().max(4000))
    .optional()
    .describe(
      "Plain environment variables. Project administrators can read them: use a secret for anything confidential.",
    ),
});
export type EnvironmentInput = z.output<typeof environmentInput>;

type Actor = { userId: string; agent?: AgentScope | null };
type Place = { organizationId: string; projectId: string };
type Link = Place & { repositoryId: string };

const e = s.projectEnvironment;
const secret = s.projectSecret;
const environmentOf = (link: Link) =>
  and(
    eq(e.organizationId, link.organizationId),
    eq(e.projectId, link.projectId),
    eq(e.repositoryId, link.repositoryId),
  );
const secretsOf = (link: Link) =>
  and(
    eq(secret.organizationId, link.organizationId),
    eq(secret.projectId, link.projectId),
    eq(secret.repositoryId, link.repositoryId),
  );

const projectOf = ({ organizationId, projectId }: Place) =>
  and(
    eq(s.project.organizationId, organizationId),
    eq(s.project.id, projectId),
  );
async function personalAllowed(tx: Tx, place: Place) {
  const [row] = await tx
    .select({ allowed: s.project.allowPersonalMachines })
    .from(s.project)
    .where(projectOf(place));
  return row?.allowed ?? false;
}

async function readSettings(tx: Database | Tx, link: Link) {
  const [row] = await tx.select().from(e).where(environmentOf(link));
  return {
    setupCommand: row?.setupCommand ?? null,
    allowedHosts: row?.allowedHosts ?? null,
    environment: projectEnvironment.parse(row?.environment ?? {}),
    updatedAt: row?.updatedAt ?? null,
  };
}

// The repositories of a project, its default first.
const linked = (tx: Database | Tx, { organizationId, projectId }: Place) =>
  tx
    .select({
      id: s.codeRepository.id,
      fullName: s.codeRepository.fullName,
      isDefault: s.codeRepositoryProject.isDefault,
    })
    .from(s.codeRepositoryProject)
    .innerJoin(
      s.codeRepository,
      and(
        eq(
          s.codeRepository.organizationId,
          s.codeRepositoryProject.organizationId,
        ),
        eq(s.codeRepository.id, s.codeRepositoryProject.repositoryId),
      ),
    )
    .innerJoin(
      s.codeConnection,
      and(
        eq(s.codeConnection.organizationId, s.codeRepository.organizationId),
        eq(s.codeConnection.id, s.codeRepository.connectionId),
      ),
    )
    .where(
      and(
        isNull(s.codeConnection.archivedAt),
        eq(s.codeRepositoryProject.organizationId, organizationId),
        eq(s.codeRepositoryProject.projectId, projectId),
      ),
    )
    .orderBy(
      sql`${s.codeRepositoryProject.isDefault} desc`,
      asc(s.codeRepositoryProject.createdAt),
      asc(s.codeRepository.fullName),
    );

function chosen<T extends { id: string }>(
  repositories: T[],
  repositoryId: string | undefined,
) {
  const found = repositoryId
    ? repositories.find((r) => r.id === repositoryId)
    : repositories[0];
  if (found) return found;
  throw repositoryId
    ? new DomainError(
        "not_found",
        tr("This repository does not serve the project."),
      )
    : new DomainError(
        "validation",
        tr(
          "Link a repository to this project first. An environment belongs to a repository.",
        ),
      );
}

export async function getProjectEnvironment(
  db: Database,
  actor: Actor,
  input: Place & { repositoryId?: string },
) {
  return db.transaction(async (tx) => {
    assertPerson(actor.agent, "reading a project's environment");
    const access = await codeAccess(tx, actor.userId, input.organizationId);
    if (!access.roster.projects.some((p) => p.id === input.projectId))
      throw new DomainError("not_found", tr("This project is unavailable."));
    if (!canLinkRepository(access, input.projectId))
      throw new DomainError(
        "forbidden",
        tr("Only this project's administrators can see its environment."),
      );
    const repositories = await linked(tx, input);
    if (!repositories.length && !input.repositoryId)
      return { repositories, repositoryId: null, environment: null };
    const { id: repositoryId } = chosen(repositories, input.repositoryId);
    const link = { ...input, repositoryId };
    const { environment, updatedAt, ...rest } = await readSettings(tx, link);
    const secrets = await tx
      .select({
        name: secret.name,
        scope: secret.scope,
        updatedAt: secret.updatedAt,
      })
      .from(secret)
      .where(secretsOf(link))
      .orderBy(asc(secret.name));
    return {
      repositories,
      repositoryId,
      environment: {
        ...rest,
        allowPersonalMachines: await personalAllowed(tx, link),
        ...environment,
        updatedAt: updatedAt?.toISOString() ?? null,
        secrets: secrets.map((one): ProjectSecretView => ({
          ...one,
          updatedAt: one.updatedAt.toISOString(),
        })),
      },
    };
  });
}

// One change of a project's environment, by one of its administrators. The
// organization's lock keeps it apart from claims and from unlinking.
async function change<T extends Record<string, unknown>>(
  db: Database,
  actor: Actor,
  input: Place & { repositoryId?: string | undefined },
  action:
    | "project.environment_changed"
    | "project.secret_set"
    | "project.secret_deleted",
  run: (tx: Tx, link: Link) => Promise<T>,
) {
  assertPerson(actor.agent, "changing a project's environment");
  return db.transaction(async (tx) => {
    const { organizationId, projectId } = input;
    await authorize(tx, actor.userId, organizationId, "factory");
    await lock(tx, organizationId);
    const access = await codeAccess(tx, actor.userId, organizationId);
    requireRepositoryLinker(access, projectId);
    await requirePart(tx, organizationId, "factory");
    const repository = chosen(await linked(tx, input), input.repositoryId);
    const link = { organizationId, projectId, repositoryId: repository.id };
    const detail = await run(tx, link);
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: actor.userId },
      action,
      target: {
        type: "project",
        id: projectId,
        label: access.roster.projects.find((p) => p.id === projectId)!.name,
      },
      detail: { repository: repository.fullName, ...detail },
    });
    // A session may have waited for exactly this.
    await signalFactory(tx, { organizationId });
    return { repositoryId: repository.id };
  });
}

const invalid = (message: string) => new DomainError("validation", message);
const values = (server: McpServer) =>
  "url" in server
    ? [server.url, ...Object.values(server.headers)]
    : [...server.command, ...Object.values(server.environment)];

// An MCP server is the agent's, so what it needs has to be the agent's too.
function checkServers(
  servers: Settings["mcpServers"],
  scopes: Map<string, ProjectSecretView["scope"]>,
) {
  for (const [name, server] of Object.entries(servers))
    for (const wanted of values(server).flatMap(secretsIn))
      if (scopes.get(wanted) !== "agent")
        throw invalid(
          scopes.has(wanted)
            ? tr(
                "The MCP server {name} uses {secret}, which only setup can read. Use a secret the agent can read.",
                { name, secret: wanted },
              )
            : tr(
                "The MCP server {name} uses {secret}. Add this secret first.",
                { name, secret: wanted },
              ),
        );
}
function checkVariables(
  variables: Settings["variables"],
  scopes: Map<string, ProjectSecretView["scope"]>,
) {
  for (const name of Object.keys(variables)) {
    const problem = variableNameProblem(name);
    if (problem) throw invalid(problem);
    if (scopes.has(name))
      throw invalid(
        tr(
          "This project has a secret {name}. A variable of the same name would replace it: choose another, or delete the secret.",
          { name },
        ),
      );
  }
}

const scopesOf = async (tx: Tx, link: Link) =>
  new Map(
    (
      await tx
        .select({ name: secret.name, scope: secret.scope })
        .from(secret)
        .where(secretsOf(link))
    ).map((row) => [row.name, row.scope]),
  );

export const updateProjectEnvironment = (
  db: Database,
  actor: Actor,
  input: Place & { repositoryId?: string | undefined } & EnvironmentInput,
) =>
  change(db, actor, input, "project.environment_changed", async (tx, link) => {
    if (input.allowPersonalMachines !== undefined) {
      await tx
        .update(s.project)
        .set({ allowPersonalMachines: input.allowPersonalMachines })
        .where(projectOf(link));
    }
    const before = await readSettings(tx, link);
    const { image, services, mcpServers, skills, variables } = input;
    const scopes = await scopesOf(tx, link);
    checkVariables(variables ?? {}, scopes);
    const given = { image, services, mcpServers, skills, variables };
    const next = projectEnvironment.safeParse({
      ...before.environment,
      ...Object.fromEntries(
        Object.entries(given).filter(([, value]) => value !== undefined),
      ),
    });
    if (!next.success) throw invalid(next.error.issues[0]!.message);
    const environment = next.data;
    checkServers(environment.mcpServers, scopes);
    const { setupCommand = before.setupCommand } = input;
    const row = {
      setupCommand: setupCommand === "" ? null : setupCommand,
      allowedHosts:
        input.allowedHosts === undefined
          ? before.allowedHosts
          : input.allowedHosts,
      environment,
      updatedById: actor.userId,
      updatedAt: sql`now()`,
    };
    await tx
      .insert(e)
      .values({ ...link, ...row })
      .onConflictDoUpdate({
        target: [e.organizationId, e.projectId, e.repositoryId],
        set: row,
      });
    // Names only: a value may be more than its author thought.
    return {
      ...(input.allowPersonalMachines !== undefined && {
        allowPersonalMachines: input.allowPersonalMachines,
      }),
      setupCommand: row.setupCommand !== null,
      allowedHosts: row.allowedHosts?.length ?? null,
      image: environment.image !== null,
      services: environment.services.map((one) => one.kind),
      mcpServers: Object.keys(environment.mcpServers),
      skills: environment.skills.map((one) => one.name),
      variables: Object.keys(environment.variables),
    };
  });

// See connectors: without its own key an installation stores no new secrets.
function assertCanStoreSecrets() {
  if (derivedCredentialsKeyInProduction(process.env))
    throw new DomainError(
      "unavailable",
      tr(
        "Project secrets cannot be stored: DELIVERY_CREDENTIALS_KEY is not set. An operator must set it and restart Lictory (see docs/operations/configuration.md).",
      ),
    );
}

function requireUnused(servers: Settings["mcpServers"], name: string) {
  const user = Object.entries(servers).find(([, server]) =>
    values(server).flatMap(secretsIn).includes(name),
  );
  if (user)
    throw new DomainError(
      "conflict",
      tr("The MCP server {server} uses {name}. Change it first.", {
        server: user[0],
        name,
      }),
    );
}

export const putProjectSecret = (
  db: Database,
  actor: Actor,
  input: Place & {
    repositoryId?: string | undefined;
    name: string;
  } & z.output<typeof projectSecretInput>,
) =>
  change(db, actor, input, "project.secret_set", async (tx, link) => {
    const { name, value, scope } = input;
    const problem = secretNameProblem(name);
    if (problem) throw invalid(problem);
    const [before] = await tx
      .select({ id: secret.id, scope: secret.scope })
      .from(secret)
      .where(and(secretsOf(link), eq(secret.name, name)));
    if (!value && !before)
      throw invalid(tr("Enter the value of {name}.", { name }));
    const { environment } = await readSettings(tx, link);
    if (Object.hasOwn(environment.variables, name))
      throw invalid(
        tr(
          "This project has a variable {name}. Remove it first: the two would replace each other.",
          { name },
        ),
      );
    if (scope === "setup" && before?.scope === "agent")
      requireUnused(environment.mcpServers, name);
    // Reading it needs the value: whoever may not see it cannot hand it to
    // the agent either.
    if (scope === "agent" && before?.scope === "setup" && !value)
      throw invalid(
        tr("Enter the value of {name} again to let the agent read it.", {
          name,
        }),
      );
    const row = { scope, updatedById: actor.userId, updatedAt: sql`now()` };
    if (value) {
      assertCanStoreSecrets();
      const id = crypto.randomUUID();
      const sealed = {
        id,
        value: sealBytes(link.organizationId, SECRET, id, Buffer.from(value)),
      };
      await tx
        .insert(secret)
        .values({ ...link, name, ...row, ...sealed })
        .onConflictDoUpdate({
          target: [
            secret.organizationId,
            secret.projectId,
            secret.repositoryId,
            secret.name,
          ],
          set: { ...row, ...sealed },
        });
    } else
      await tx
        .update(secret)
        .set(row)
        .where(and(secretsOf(link), eq(secret.name, name)));
    return { name, scope, valueChanged: Boolean(value) };
  });

export const deleteProjectSecret = (
  db: Database,
  actor: Actor,
  input: Place & { repositoryId?: string | undefined; name: string },
) =>
  change(db, actor, input, "project.secret_deleted", async (tx, link) => {
    const { name } = input;
    requireUnused((await readSettings(tx, link)).environment.mcpServers, name);
    const gone = await tx
      .delete(secret)
      .where(and(secretsOf(link), eq(secret.name, name)))
      .returning({ id: secret.id });
    if (!gone.length)
      throw new DomainError(
        "not_found",
        tr("This project has no such secret."),
      );
    return { name };
  });

// ------------------------------------------------------- for a machine

export type Given = {
  setupCommand: string | null;
  allowedHosts: string[] | null;
  environment: AssignedEnvironment;
  secretIds: string[];
};
const nothing = (): Given => ({
  setupCommand: null,
  allowedHosts: null,
  environment: assignedEnvironment.parse({}),
  secretIds: [],
});

// Whose environment a session gets: its project's for the repository it works
// in. One that belongs to no project gets that of the only project its
// repository serves, when its agent may work there.
async function linkOf(
  tx: Tx,
  session: Pick<SessionRow, "organizationId" | "projectId" | "agentId">,
  repositoryId: string,
): Promise<Link | null> {
  const p = s.codeRepositoryProject;
  const { organizationId } = session;
  const links = await tx
    .select({ projectId: p.projectId, projectIds: s.agent.projectIds })
    .from(p)
    .innerJoin(
      s.agent,
      and(
        eq(s.agent.organizationId, p.organizationId),
        eq(s.agent.id, session.agentId),
      ),
    )
    .where(
      and(
        eq(p.organizationId, organizationId),
        eq(p.repositoryId, repositoryId),
        session.projectId ? eq(p.projectId, session.projectId) : undefined,
      ),
    )
    .limit(2);
  if (links.length !== 1) return null;
  const { projectId, projectIds } = links[0]!;
  if (projectIds && !projectIds.includes(projectId)) return null;
  return { organizationId, projectId, repositoryId };
}

// Its values, opened. Throws a DomainError that says what to do when today's
// key does not open one.
async function openSecrets(tx: Tx, link: Link, ids?: string[]) {
  const rows = await tx
    .select()
    .from(secret)
    .where(and(secretsOf(link), ids && inArray(secret.id, ids)))
    .orderBy(asc(secret.name));
  return rows.map(({ id, name, scope, value }) => {
    try {
      const opened = openBytes(link.organizationId, SECRET, id, value);
      return { id, name, scope, value: opened.toString("utf8") };
    } catch {
      throw invalid(
        tr(
          "The project's secret {name} cannot be opened with today's key. A project administrator has to enter it again.",
          { name },
        ),
      );
    }
  });
}

export async function environmentFor(
  tx: Tx,
  session: Pick<
    SessionRow,
    "organizationId" | "projectId" | "agentId" | "readOnly"
  >,
  repositoryId: string | undefined,
  { ownerId }: { ownerId: string | null },
): Promise<Given> {
  const link = repositoryId ? await linkOf(tx, session, repositoryId) : null;
  if (!link) return nothing();
  const { setupCommand, allowedHosts, environment } = await readSettings(
    tx,
    link,
  );
  const personal = ownerId !== null && !(await personalAllowed(tx, link));
  if (!session.readOnly && !personal) {
    const secrets = await openSecrets(tx, link);
    return {
      setupCommand,
      allowedHosts,
      environment: { ...environment, trusted: [], secrets },
      secretIds: secrets.map(({ id }) => id),
    };
  }
  // A session that only reads gets no secret, and nothing that needs one.
  const [configured] = await tx
    .select({ id: secret.id })
    .from(secret)
    .where(secretsOf(link))
    .limit(1);
  return {
    setupCommand: session.readOnly && configured ? null : setupCommand,
    allowedHosts,
    environment: {
      ...environment,
      ...(personal && configured && { secretsWithheld: true }),
      mcpServers: Object.fromEntries(
        Object.entries(environment.mcpServers).filter(
          ([, server]) => !values(server).flatMap(secretsIn).length,
        ),
      ),
      trusted: [],
      secrets: [],
    },
    secretIds: [],
  };
}

// The secrets of a live attempt once more, for its machine after a crash: it
// takes the work out of the sandbox and has to know what must not leave the
// machine in it.
export async function secretsOnceMore(
  tx: Tx,
  session: Pick<
    SessionRow,
    "organizationId" | "projectId" | "agentId" | "readOnly"
  >,
  repositoryId: string | undefined,
  ids: string[],
  ownerId: string | null,
) {
  const link =
    ids.length && repositoryId && !session.readOnly
      ? await linkOf(tx, session, repositoryId)
      : null;
  return link && (ownerId === null || (await personalAllowed(tx, link)))
    ? (await openSecrets(tx, link, ids)).map(({ id, name, value }) => ({
        id,
        name,
        value,
      }))
    : [];
}
