---
name: lictory-product
description: Lictory's product judgment. Use before designing or changing a user-facing feature, a workflow, AI behavior, UI copy, notifications or documentation, and when deciding whether a feature belongs in Lictory.
---

# Lictory product judgment

Terms: [glossary](../../../docs/internals/glossary.md). Concepts:
[the software factory](../../../docs/internals/software-factory.md),
[agents at work](../../../docs/internals/agents-at-work.md).

```text
Conversation → Specification → Agents → Code → Shipped
  promote       approve a       claim ready    merge (person, or   Definition
  (person)      revision        work, ask      Autopilot when      of Done
                (people only)   when unsure    every check passes) (evidence)
```

**The central question:** does the feature help people and agents turn
incomplete intent into an agreed, implementation-ready specification, deliver
that work with everyday essentials, or let agents do work between human
decisions with an accountable owner, evidence and history? If it turns Lictory
into a time tracker, capacity planner, portfolio suite or generic workflow
builder, or adds process without clarity, traceability or readiness, it does
not belong.

## Principles

1. **Requirements are reviewed like code.** Revisions, diffs, anchored inline
   discussions, suggestions, reviewers, approvals, readiness checks and
   history are the product, never a rich-text editor with comments.
2. **Human decisions remain authoritative.** AI and agents draft, question,
   implement, review code and open pull requests; people decide what enters a
   specification. AI-changed text reads as proposed. Rank approved
   specifications, decisions and Spaces pages above transient discussion.
3. **Collaboration reduces meetings.** Anchor discussions to exact text,
   sections, revisions or proposed changes, not a generic comment feed.
   Channels start conversations; promote conclusions into proposals,
   decisions or anchored discussions that link back. A channel is never the
   only record of a decision.
4. **Product, engineering and QA are equal participants.** Never encode
   Product writes, Engineering approves. Surface concerns per discipline
   without forcing every discipline to fill every field.
5. **Delivery is native.** One system owns work items, boards, backlogs,
   iterations, estimates and relations, with Linear-like simplicity. No dual
   tracking of another delivery system, no transition-rule workflow builders.
   Readiness gates starting spec-backed work per project policy.
6. **Readiness is evidence, not a status label.** Checks (content present, no
   open blocking threads, approvals valid on the current revision, policy
   checks); status summarizes them.
7. **Approvals belong to revisions.** Material changes invalidate earlier
   approvals; show the approved revision beside the current one.
8. **Agents are participants with accountable people.** Name, owner, scope.
   Agents claim only work the readiness policy allows; done comes from the
   Definition of Done, not the agent's report.
9. **Complexity is the enemy.** Strong defaults, explicit state, fewer
   concepts, boring infrastructure. A small team starts with no
   configuration. Find the actual invariant and implement the smallest model
   that preserves it; reversible over destructive; events only where history,
   async work, integrations, notifications or audit need them. If the basic
   workflow needs a tutorial, simplify the workflow.

A specification moves
`Proposal → Refinement → Review ⇄ Revision → Approved → Breakdown → Ready → Deliver`
and may return to an earlier stage; every transition stays in history. Git
semantics drive the mechanics, but UI language stays in requirements terms
(Revision, not commit; Thread, not inline comment; Approved specification, not
merge): product and QA people never need Git.

## Lictory Intelligence

AI improves information quality: missing information, contradictions,
ambiguity, impact, related knowledge, edge cases and decomposition, before
style.

```text
Bad:    "Rewrite this story professionally."
Better: "The requirement describes a retry but does not define idempotency."
```

- Present AI changes as proposals with what was found, the evidence used and
  the content that would change. Cite internal knowledge.
- Code describes implementation; specifications describe intended behavior.
  Never present model inference from source code as product behavior.
- Separate prompt construction, retrieval, model execution, structured output
  validation and product behavior. Reject output that fails validation.
- A provider that is down, rate limited, slow or invalid is an ordinary
  failure: say what happened and how to retry, keep the person's work, never
  pass a check or approve because the model failed. Human decisions never
  wait on a model.
- Provider differences (no speech model for dictation) are honest facts, not
  disable switches. The only model-less moment is instance setup.

## UI

- **Document first.** Keep the specification central and workflow state
  (revision, blockers, reviewers, approvals, readiness) visible, not in
  modals, dense grids or wide tables.
- **Asynchronous.** Server state is authoritative; clients tolerate
  reconnection, duplicate or reordered events, concurrent edits and stale
  views.
- **Performance is product.** No unnecessary rerenders, full-document sends
  for small changes, unbounded lists, repeated diffs, oversized AI context,
  decorative animation or polling when events exist. Measure before adding
  optimization machinery.
- **Notifications unblock work:** review requests, blocking comments,
  invalidated approvals, ready transitions, mentions, agent sessions waiting
  on a person. Digest the rest.

## Writing

UI copy, docs and commit messages are dry and direct: short sentences,
glossary terms, the concrete fact the reader needs, no paragraph that restates
its heading, an example over an abstract paragraph.

```text
Before: "Lictory makes it easy to keep your approvals up to date!"
After:  "Editing the text makes earlier approvals stale."
```

Errors name the problem, partial success and the fix:
`"3 messages were not posted to #payments (4 succeeded). Invite the Lictory app to #payments and retry the 3 messages."`

## Documentation and pull requests

Durable concepts go in `docs/internals/`, runbooks in `docs/operations/`,
each linked from `docs/README.md`; document concepts, not lists of files,
endpoints or fields. One coherent problem per pull request; fill in the
affected surfaces of `.github/pull_request_template.md`; add `## Release notes`
when user-facing behavior changes or an upgrade needs action; attach
screenshots for UI.
