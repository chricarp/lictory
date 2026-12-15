import {
  ChevronRight,
  ChevronUp,
  CornerLeftUp,
  ShieldCheck,
} from "lucide-react";

// Diagrams of Lictory Factory in the documentation's tray and card language
// (see Lifecycle and SpaceAccess): real text in semantic lists, so they read
// the same aloud, in either theme and at phone width.

const loopStages = [
  {
    name: "Channel",
    actor: "People & agents",
    detail: "Discuss an issue or idea, then promote what matters",
  },
  {
    name: "Specification",
    actor: "People decide",
    detail: "Refine revisions, resolve threads, approve and reach Ready",
  },
  {
    name: "Claim & build",
    actor: "Agent on runner",
    detail: "Claims agreed work, edits in a worktree, opens a PR",
  },
  {
    name: "Checks & merge",
    actor: "Person or Autopilot",
    detail: "Required checks pass; a person merges, or Autopilot does",
  },
  {
    name: "Done",
    actor: "Definition of Done",
    detail: "Evidence moves the item to Done and records the revision",
  },
] as const;

export function FactoryLoop() {
  return (
    <figure className="not-prose my-8">
      <div className="bg-fd-muted ring-fd-border rounded-[1.375rem] p-1.5 ring-1 ring-inset">
        <ol
          aria-label="How work moves through Lictory"
          className="grid gap-1.5 sm:grid-cols-5"
        >
          {loopStages.map((stage, index) => (
            <li
              key={stage.name}
              className="bg-fd-card relative rounded-2xl px-3.5 py-3 shadow-[0_0_0_1px_var(--color-fd-border)]"
            >
              <span className="text-fd-muted-foreground font-mono text-[10.5px] tracking-[0.08em] uppercase">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="mt-2 flex items-center gap-1.5 text-sm font-semibold tracking-[-0.01em]">
                <span
                  aria-hidden
                  className={
                    index === loopStages.length - 1
                      ? "size-1.5 rounded-full bg-(--brand)"
                      : "bg-fd-foreground/30 size-1.5 rounded-full"
                  }
                />
                {stage.name}
              </span>
              <span className="text-fd-muted-foreground mt-1 block font-mono text-[10.5px] tracking-[0.04em]">
                {stage.actor}
              </span>
              <span className="text-fd-muted-foreground mt-1.5 block text-xs leading-snug">
                {stage.detail}
              </span>
              {index < loopStages.length - 1 && (
                <span
                  aria-hidden
                  className="bg-fd-card text-fd-muted-foreground absolute top-1/2 -right-[11px] z-10 hidden size-5 -translate-y-1/2 place-items-center rounded-full shadow-[0_0_0_1px_var(--color-fd-border)] sm:grid"
                >
                  <ChevronRight className="size-3" />
                </span>
              )}
            </li>
          ))}
        </ol>
        <p className="px-3 pt-2.5 pb-1.5 text-xs leading-snug sm:text-center">
          <span className="text-fd-foreground font-medium">
            People make the decisions.
          </span>{" "}
          <span className="text-fd-muted-foreground">
            Specification approvals, accepted scope, resolved discussions and
            autonomy policies stay with people. Text is never permission.
          </span>
        </p>
      </div>
      <figcaption className="text-fd-muted-foreground mt-2.5 text-xs">
        One loop from conversation to merged code, with every approval and check
        recorded in Lictory.
      </figcaption>
    </figure>
  );
}

const workplaces = [
  {
    name: "In Lictory",
    touches: "Work items, pages, channels, code host issues and connectors",
    needs: "Nothing to install — uses the instance's language model",
    forJobs: "Issue triager, Planner, Analyst, On-call, Scribe",
  },
  {
    name: "On a runner",
    touches: "A git worktree, shell commands, code branches and pull requests",
    needs:
      "lictory-runner with Claude Code, Codex, OpenCode, Gemini CLI or the built-in agent",
    forJobs: "Developer, Reviewer and repository automation",
  },
  {
    name: "External MCP client",
    touches: "Lictory's MCP tools allowed by the agent's scope",
    needs: "An agent access token and POST /api/mcp",
    forJobs: "Your own editor, terminal agent or external routine",
  },
] as const;

export function AgentWorkplaces() {
  return (
    <figure className="not-prose my-8">
      <div className="bg-fd-muted ring-fd-border rounded-[1.375rem] p-1.5 ring-1 ring-inset">
        <p className="text-fd-muted-foreground px-2.5 pt-1.5 pb-2 font-mono text-[10.5px] tracking-[0.08em] uppercase">
          Three places an agent works
        </p>
        <ul
          aria-label="Where agents work"
          className="grid gap-1.5 sm:grid-cols-3"
        >
          {workplaces.map((place) => (
            <li
              key={place.name}
              className="bg-fd-card rounded-2xl px-3.5 py-3 shadow-[0_0_0_1px_var(--color-fd-border)]"
            >
              <span className="flex items-center gap-1.5 text-sm font-semibold tracking-[-0.01em]">
                <span
                  aria-hidden
                  className="bg-fd-foreground/30 size-1.5 rounded-full"
                />
                {place.name}
              </span>
              <dl className="mt-2 grid gap-1.5 text-xs leading-snug">
                <div>
                  <dt className="text-fd-muted-foreground font-mono text-[10.5px] tracking-[0.08em] uppercase">
                    Can touch
                  </dt>
                  <dd>{place.touches}</dd>
                </div>
                <div>
                  <dt className="text-fd-muted-foreground font-mono text-[10.5px] tracking-[0.08em] uppercase">
                    Needs
                  </dt>
                  <dd>{place.needs}</dd>
                </div>
                <div>
                  <dt className="text-fd-muted-foreground font-mono text-[10.5px] tracking-[0.08em] uppercase">
                    Typical roles
                  </dt>
                  <dd>{place.forJobs}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <p className="text-fd-muted-foreground px-2.5 pt-3 pb-2 font-mono text-[10.5px] tracking-[0.08em] uppercase">
          Authority boundary · every agent
        </p>
        <div className="bg-fd-card flex items-start gap-2.5 rounded-2xl px-3.5 py-3 shadow-[0_0_0_1px_var(--color-fd-border)]">
          <ShieldCheck
            aria-hidden
            className="text-fd-muted-foreground mt-0.5 size-3.5 shrink-0"
          />
          <p className="text-xs leading-snug">
            <span className="block text-sm font-semibold tracking-[-0.01em]">
              Owner permissions narrowed by scope
            </span>
            <span className="text-fd-muted-foreground">
              Every action is attributed as “Agent via Owner”. An agent never
              exceeds its owner, widens its own scope, or approves for a person.
            </span>
          </p>
        </div>
      </div>
      <figcaption className="text-fd-muted-foreground mt-2.5 text-xs">
        An agent in Lictory can move to a runner (or back) whenever it has no
        session running.
      </figcaption>
    </figure>
  );
}

const deliveryStages = [
  {
    name: "Ready",
    actor: "Person",
    detail: "Accepts revision N for delivery",
  },
  {
    name: "Claim",
    actor: "Dispatcher",
    detail: "Build or Autopilot hands the item to an implementer agent",
  },
  {
    name: "Session",
    actor: "Agent on runner",
    detail: "Works in a branch; Lictory opens the PR",
  },
  {
    name: "Checks & merge",
    actor: "Person or Autopilot",
    detail: "Required checks pass, then the PR merges",
  },
  {
    name: "Done",
    actor: "Definition of Done",
    detail: "Its checks pass; the revision is recorded as delivered",
  },
] as const;

export function ReadyToDone() {
  return (
    <figure className="not-prose my-8">
      <div className="bg-fd-muted ring-fd-border rounded-[1.375rem] p-1.5 ring-1 ring-inset">
        <ol
          aria-label="From ready specification to Done"
          className="grid gap-1.5 sm:grid-cols-5"
        >
          {deliveryStages.map((stage, index) => (
            <li
              key={stage.name}
              className="bg-fd-card relative rounded-2xl px-3.5 py-3 shadow-[0_0_0_1px_var(--color-fd-border)]"
            >
              <span className="text-fd-muted-foreground font-mono text-[10.5px] tracking-[0.08em] uppercase">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="mt-2 flex items-center gap-1.5 text-sm font-semibold tracking-[-0.01em]">
                <span
                  aria-hidden
                  className={
                    index === deliveryStages.length - 1
                      ? "size-1.5 rounded-full bg-(--brand)"
                      : "bg-fd-foreground/30 size-1.5 rounded-full"
                  }
                />
                {stage.name}
              </span>
              <span className="text-fd-muted-foreground mt-1 block font-mono text-[10.5px] tracking-[0.04em]">
                {stage.actor}
              </span>
              <span className="text-fd-muted-foreground mt-1.5 block text-xs leading-snug">
                {stage.detail}
              </span>
              {index < deliveryStages.length - 1 && (
                <span
                  aria-hidden
                  className="bg-fd-card text-fd-muted-foreground absolute top-1/2 -right-[11px] z-10 hidden size-5 -translate-y-1/2 place-items-center rounded-full shadow-[0_0_0_1px_var(--color-fd-border)] sm:grid"
                >
                  <ChevronRight className="size-3" />
                </span>
              )}
            </li>
          ))}
        </ol>
        <div aria-hidden className="relative hidden h-9 sm:block">
          <svg
            className="text-fd-foreground/55 absolute inset-0 size-full overflow-visible"
            viewBox="0 0 100 36"
            preserveAspectRatio="none"
          >
            {/* Out of Session and back into it: the session waits, then
                resumes. */}
            <path
              d="M46 0 V14 Q46 22 50 22 Q54 22 54 14 V4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span className="bg-fd-card text-fd-muted-foreground absolute top-0 left-[54%] grid size-4 -translate-x-1/2 -translate-y-0.5 place-items-center rounded-full shadow-[0_0_0_1px_var(--color-fd-border)]">
            <ChevronUp className="size-3" />
          </span>
        </div>
        <p className="flex items-start gap-2 px-3 pt-1 pb-2 text-[13px] leading-snug sm:justify-center sm:text-center">
          <CornerLeftUp
            aria-hidden
            className="text-fd-muted-foreground mt-0.5 size-3.5 shrink-0 sm:hidden"
          />
          <span>
            <span className="text-fd-foreground block font-medium">
              Need clarification or permission → session waits on a person
            </span>
            <span className="text-fd-muted-foreground block">
              Questions open a blocking discussion on the specification;
              resolving it resumes the session without dropping the claim.
            </span>
          </span>
        </p>
      </div>
      <figcaption className="text-fd-muted-foreground mt-2.5 text-xs">
        Completed is the agent&apos;s claim, not proof. The item moves to Done
        only when the Definition of Done passes.
      </figcaption>
    </figure>
  );
}
