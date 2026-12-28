# Connect a pilot

Keep the server CLI, Factory machines and an external MCP client separate. An external client uses its own model. Installing this skill grants no access.

## Give the client access

Follow [Connect your agent](https://docs.lictory.com/integrations/agents.md). The person creates an **Own client (MCP)** agent with minimum project access. Use its token, never a personal access token. Start read-only. Have the person inject LICTORY_TOKEN into the client environment and restart it. For one client, substitute the server origin and preserve the single quotes.

```sh
claude mcp add --transport http lictory https://lictory.example.com/api/mcp --header 'Authorization: Bearer ${LICTORY_TOKEN}'
codex mcp add lictory --url https://lictory.example.com/api/mcp --bearer-token-env-var LICTORY_TOKEN
```

Call `listOrganizations`, confirm the organization, then `getWorkspace` with its exact organizationId. Confirm visible projects and tools. Use the [schemas](https://docs.lictory.com/reference/mcp.md) returned by the installation. If a capability is missing, have the person do that step. Never substitute broader credentials.

## Prepare Factory

- An administrator connects a [code host](https://docs.lictory.com/integrations/code-hosts.md) and adds the webhook. Prefer a GitHub App. For GitLab use a narrow project token with api scope for writes. Sessions receive stored tokens with their full access. For private GitLab confirm CODE_HOST_PRIVATE_HOSTS reaches the API and worker, plus HTTPS trust from the services and machine. Stop if the deployment cannot pass that setting.
- Have the owner open **Machines → Connect a machine** on a trusted installation. The person runs the generated command privately with shell history disabled. The token expires after one hour and works once. Verify the [machine](https://docs.lictory.com/factory/machines.md) connects. It controls Docker.
- Select an [agent](https://docs.lictory.com/factory/agents.md) with an owner, coding tool and budget. For a coding plan, sign in on that machine and refresh its status. Keep Assist.

## Make the first changes

Require authorized read/write scope and an explicit request for each action. Supply organizationId throughout. Discover IDs from results. For tools supporting mutationId, use a fresh UUID per action and reuse it only to retry that same action.

1. Reuse an existing project. Otherwise an organization administrator's authorized agent can call [createProject](https://docs.lictory.com/reference/mcp/projects.md) with name and an unused key such as PAY. Refresh `getWorkspace`.
2. For Work & Spaces, call [createWorkItem](https://docs.lictory.com/reference/mcp/work-items.md) with projectId, the project's Task typeId, parentId null and a title. Verify with `getWorkItem`. This creates backlog work without starting a session.
3. For Factory, call `listCodeRepositories` and `listCodeHostRepositories`. With project administration rights, call [linkCodeRepository](https://docs.lictory.com/reference/mcp/code.md) with connectionId, repository full name and projectId. Confirm the link before continuing.
4. Only when asked to run a new task, check `listAgents`, costs and repository. Call [startTask](https://docs.lictory.com/reference/mcp/factory.md) with agentId, projectId, repositoryId, way solo and a bounded prompt. This creates a new item and starts spending. Avoid duplicating an existing task.
5. Report the returned item key and evidence. Leave approvals and merges to people. The owner can revoke access on **Connection**.
