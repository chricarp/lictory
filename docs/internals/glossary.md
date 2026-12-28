# Glossary

The terms code, APIs, UI copy and docs use. Say **project**, never
_product_, for the work area inside an organization.
The Italian terms are in [Languages](languages.md#italian).

- **Organization:** Company or workspace containing people, agents, projects, teams, channels, spaces, integrations and policies.
- **Part:** What an organization uses Lictory for: **Work & Spaces** (`work`) or the **Factory** (`factory`), one or both; an administrator switches them and nothing is deleted. See [parts](parts.md).
- **Project:** Product area inside an organization (e.g. Payments); owns work items and keys (`PAY-142`), members, disciplines, workflow, types, sprints and readiness policy. Members only, or open to the organization ([project access](project-access.md)).
- **Team:** Vertical group inside one project; narrows boards/backlogs and grants access to team spaces, owns no workflow config, grants no item capabilities. A work item belongs to exactly one project and optionally one team; moving it between teams never changes its key, status or iteration.
- **Application / project role:** Administrative authority (Better Auth org owner/admin, project admin/member). Grants no work-item capabilities.
- **Instance administrator:** Manages one installation's accounts, instance admins, organizations, AI provider and access policy; has no access to any organization's work.
- **Discipline:** Per-project kind of work (Product, Engineering, QA, Security, UX); its name is the review responsibility, and it grants its members' work-item capabilities (edit specifications, change properties, request reviews, be asked to review). A person may hold several, different per project. Never conflate with roles.
- **Work item / type:** Unit of work (`PAY-142`) with an org-wide type (Epic, Story, Task, Bug, Subtask by default). Carries hierarchy level and whether it has a specification; only spec-backed types are refined, reviewed and checked for readiness.
- **Proposal / Specification:** Rough initial intent refined into the structured behavioral contract being reviewed.
- **Revision:** Immutable snapshot of specification content; basis for diffs, approvals and stale-review detection.
- **Live draft:** Shared real-time working tree of a page branch or specification; never history until sealed into a commit or revision, and only commits and revisions are reviewed, approved or published.
- **Review / Approval:** Request for people or a discipline to evaluate a revision; approval binds to that revision and stales on material edits.
- **Thread / Suggestion:** Context-anchored discussion (open/resolved, blocking/non-blocking) vs actionable proposed text change (accepted creates a new revision).
- **Check / Decision:** Automated readiness check (informative or blocking per the project's readiness policy) vs durable conclusion promoted from discussion.
- **Delivery item / Workflow status:** Child item recording `sourceRevisionId`; project status in fixed category (`backlog`, `unstarted`, `started`, `done`, `canceled`), always separate from refinement state (`draft`, `refinement`, `in_review`, `ready`).
- **Sprint / Relation:** Time-box (`iteration` in code); in a project that schedules them automatically it is called a cycle (one active per project); reports come from recorded events and freeze at completion. Directed link: `blocks`, `relates`, `duplicates`.
- **Space / Page / Publish:** Knowledge container (org/project/team) of nested pages with commits, branches and PRs; publishing updates `main`. Editable by members of its project or team by default, or restricted to named people. Not work items.
- **Channel:** Named org/project/team conversation (plus fixed-member DMs) with people and agents; one-level threads; promotes outcomes to proposals, decisions or anchored discussions.
- **Agent / Role / Steering:** Non-human member (`owner ∩ scope`): a coding harness on a machine, a hosted agent in Lictory, an external MCP client, or Lictory Intelligence. Role: short display role + home (grants nothing). Steering: versioned instructions recorded per session; only the owner changes them, never the agent.
- **Agent memory / Session:** Owner/admin-private notes (information, never permission or team knowledge; retiring a note keeps the record). One task run with append-only event log and steering thread; it can wait for a person's answer or approval.
- **Task:** What a person gives an agent: one plain work item and the session that works on it. The Task type is only its default type.
- **Machine / Claim / Responsibility:** A computer running `lictory-machine`; connects outbound, holds leases, gets short-lived scoped credentials per session (hosted agents need none). Lease by a session on one item the readiness policy allows to start. Standing task on a schedule or an event from a fixed catalog; each firing is one session attributed to the responsibility and the person who set it, at most once per slot or event.
- **Autonomy policy / Definition of Done:** Project factory level: `Assist` (agents help when asked), `Build` (ready work dispatched to agents; people merge) or `Autopilot` (Lictory merges an agent's pull request when every required check passes). Delivery checks (linked PR merged, required CI passed, reviewer approval, acceptance criteria verified) that complete an item and record the delivered revision.
- **Code host:** GitHub, GitLab or Bitbucket via adapter; owns repos, branches, PRs, issues and checks; Lictory owns links to work items.
