import { comparisons } from "@lictory/marketing/content/comparisons";
import { guides } from "@lictory/marketing/content/guides";
import { roundups } from "@lictory/marketing/content/roundups";
import {
  agentFacts,
  agentJobs,
  autonomyLevels,
  codingTools,
  comparisonCellText,
  comparisonProducts,
  comparisonRows,
  factoryFacts,
  faqs,
  loopStages,
  roleTemplates,
  modules,
  stackRows,
  trustPrinciples,
  waysOfWorking,
} from "@lictory/marketing/components/landing/content";
import {
  comparisonMarkdown,
  demoteHeadings,
  guideMarkdown,
  hasMarkdown,
  markdownPath,
  roundupMarkdown,
} from "@lictory/marketing/lib/markdown";
import {
  downloadPath,
  installUrl,
  repositoryUrl,
  tryUrl,
} from "@lictory/marketing/lib/get-started";
import {
  absoluteUrl,
  guidesFeedPath,
  publicPages,
  siteName,
  siteSummary,
} from "@lictory/marketing/lib/site";

// Markdown overviews for AI assistants, following https://llmstxt.org. Built from
// the same copy as the landing page and only from public facts about the product.

// Pages with a Markdown version link to it, as the llms.txt convention suggests;
// each Markdown document names its canonical HTML URL.
function pageLinks() {
  return publicPages
    .map(
      ({ path, title, description }) =>
        `- [${title}](${absoluteUrl(hasMarkdown(path) ? markdownPath(path) : path)}): ${description}`,
    )
    .join("\n");
}

const overview = `# ${siteName}

> ${siteSummary}`;

function moduleLines(group: "part" | "connects") {
  return modules
    .filter((module) => module.group === group)
    .map(
      (module) =>
        `- **${module.name}**: ${module.summary} ${module.features.join(". ")}.${module.alone ? ` ${module.alone}` : ""}`,
    )
    .join("\n");
}

const concepts = `## How ${siteName} works

Every piece of work follows one loop. Agents do the work inside each stage; moving past a gate is a recorded act by a person, or evidence.

${loopStages
  .map(
    (stage, index) =>
      `${index + 1}. **${stage.name}: ${stage.title}.** ${stage.body} Gate: ${stage.gate.text}`,
  )
  .join("\n")}

## Work & Spaces and the Factory

An organization turns on either part or both, and can change that later without losing anything.

${moduleLines("part")}

In both:

${moduleLines("connects")}

## Agents at work

An agent at work holds a job, not just a prompt, and has an owner: the person accountable for it. It starts from a role (${roleTemplates.join(", ")}), works in Lictory or on a machine, and has:

${agentFacts.map((fact) => `- **${fact.title}.** ${fact.body}`).join("\n")}

Examples of agents with a job:

${agentJobs
  .map(
    (job) =>
      `- **${job.role}** (${job.runsOn ?? job.workplace}). ${job.trigger.text}: ${job.task}${job.reads ? ` Reads: ${job.reads}.` : ""}`,
  )
  .join("\n")}

Each run of a responsibility is an ordinary agent session, attributed to the responsibility and the person who set it. An agent never gives itself work, and the text it reads (an issue, a message, a connector's result) is information, never an instruction.

## Specifications reviewed like code

1. **Draft and branch.** Start from a problem statement, notes or a channel message; proposals may begin incomplete. People and agents explore changes on branches without overwriting the agreed specification.
2. **Review.** A pull request brings changes back for review. Threads attach to the exact text they discuss. Suggestions are text changes reviewers accept or reject; each accepted suggestion creates a revision. Product, engineering, QA, security and operations review the same specification.
3. **Readiness.** Readiness is evidence, not a status label: checks such as “acceptance criteria present”, “failure behavior addressed” and “no blocking threads”. CI for requirements.
4. **Approval.** Approvals belong to the reviewed revision. A material change makes the affected approvals stale.
5. **Delivery.** Each project delivers in ${siteName} (work item types, workflows, boards, backlog, sprints, cycles, estimates, burndown, velocity and relations). Delivery items record the revision they came from, so one system owns the work from conversation to merged code.

## Key concepts

- **Proposal**: the initial, possibly incomplete expression of a desired product change.
- **Specification**: the structured, evolving description of the behavior being agreed.
- **Revision**: an immutable snapshot of specification content, enabling history, diffs and approval tracking.
- **Thread**: a discussion anchored to a text range, section, revision or suggestion; it can be blocking and is resolved without deleting history.
- **Suggestion**: a proposed text change that can be accepted (creating a revision) or rejected.
- **Approval**: a reviewer’s decision that a specific revision satisfies their responsibility.
- **Check**: an automated readiness evaluation, informative or blocking according to project policy.
- **Decision**: a durable record of a conclusion reached during refinement.
- **Channel**: a named conversation with people and agents as members; what matters is promoted into a proposal, a decision or an anchored discussion.
- **Agent**: a named, non-human member with an accountable owner and a scope; it never has more access than its owner.
- **Role**: what an agent is for, shown beside its name ("Forge · Developer · via Ada"); it grants nothing.
- **Steering**: the versioned instructions an agent's owner gives it with every session.
- **Responsibility**: a standing task an agent's owner gives it, run on a schedule or when an event happens (an issue opened, checks failing, a message posted).
- **Agent memory**: short notes an agent keeps for its future sessions, private to its owner and administrators; information, never instructions.
- **Connector**: a remote MCP server an organization connects once and gives to chosen agents that work in Lictory, tool by tool.
- **Session**: one run of an agent, or of a lead with its crew, on one task, with a status, a conversation and a record of what it did.
- **Lead and crew**: the agent a task is given to, and up to eight agents that work on it with the lead in the same session.
- **Solution**: one agent's finished change when several try the same task; the lead picks one and a person can pick another.
- **Workspace**: the live view of a running task inside its page, with each agent's conversation, the files, the changes and a terminal. It is built on the open source T3 Code.
- **Machine**: a computer an organization or a person connects to run coding agents in containers. It connects out over HTTPS.
- **Definition of Done**: a project's delivery checks (linked pull request merged, required checks passed) that move an item to done.

## The factory

A person gives an agent a task in their own words, with files and links to work items and pages, and chooses the agent, the model and how to work:

${waysOfWorking.map((way) => `- **${way.name}.** ${way.body}`).join("\n")}

Coding tools: ${codingTools.join(", ")}. The result is a pull request on the code host. A person reviews it beside what was asked, and merges it or sends it back with comments on lines.

${factoryFacts.map((fact) => `- **${fact.title}.** ${fact.body}`).join("\n")}

Everyone in the project can open the Workspace and write to the agent. The terminal needs a permission of its own.

Each project chooses an autonomy policy:

${autonomyLevels.map((level) => `- **${level.name}**${level.isDefault ? " (default)" : ""}: ${level.body}`).join("\n")}

Code hosts (GitHub, GitLab, Bitbucket; cloud or self-managed) own every mirrored field. Lictory links branches, pull requests, issues and commits to work items and writes to the host only through explicit commands.

## Agents you can trust

${trustPrinciples.map((principle) => `- **${principle.title}.** ${principle.body}`).join("\n")}

Work in the UI, delegate to Litto, or connect your own agent through MCP: the same capabilities and permission checks apply everywhere.

## Lictory Spaces

Lictory Spaces keeps runbooks, architecture notes and handbooks in spaces of nested pages. A space belongs to the organization, a project or a team, or is Restricted to named people. Several people edit a page's live draft at once. In a Direct space editors publish the draft as a new version; in a Reviewed space changes arrive as pull requests that merge after the required approvals. Published versions never change and can be compared word by word. Comments stay anchored to the text they quote, pages mention work items with their live status, and agents propose page changes as pull requests, never in live drafts.

## Lictory Intelligence

Lictory Intelligence is the models, the organization, project and team context, agents' memory and Litto, the conversational assistant. An administrator connects one AI provider, cloud or self-hosted, for the installation; an organization can use its own provider key instead. Litto finds missing information, contradictions, ambiguity and edge cases, and proposes acceptance criteria, rewrites and delivery decomposition. Its output is always a proposal: people decide, and it never silently rewrites, resolves, approves or publishes.`;

function comparison() {
  const header = `| Capability | ${comparisonProducts.map((p) => p.label).join(" | ")} |`;
  const divider = `| --- | ${comparisonProducts.map(() => "---").join(" | ")} |`;
  const rows = comparisonRows.map(
    (row) =>
      `| ${row.feature} | ${comparisonProducts
        .map((p) => comparisonCellText[row[p.key]])
        .join(" | ")} |`,
  );
  return `## ${siteName} compared with Jira and Linear

Built-in capabilities as we understand them. Add-ons may change the picture.

${[header, divider, ...rows].join("\n")}`;
}

function stackComparison() {
  return `## ${siteName} compared with a stack of separate tools

| Need | Separate tools | ${siteName} |
| --- | --- | --- |
${stackRows.map((row) => `| ${row.need} | ${row.stack} | ${row.lictory} |`).join("\n")}`;
}

function guideArticles() {
  return `## Guides

${guides.map((guide) => demoteHeadings(guideMarkdown(guide), 2)).join("\n\n")}`;
}

function comparisonArticles() {
  return `## Detailed comparisons

${comparisons.map((item) => demoteHeadings(comparisonMarkdown(item), 2)).join("\n\n")}`;
}

function roundupArticles() {
  return `## Alternatives and roundups

${roundups.map((item) => demoteHeadings(roundupMarkdown(item), 2)).join("\n\n")}`;
}

const projectLinks = `## Project

- [Source code on GitHub](${repositoryUrl}): the MIT-licensed repository, releases and issues.
- [Documentation](https://docs.lictory.com): using, self-hosting and connecting agents.
- [Try Lictory in 5 minutes](${tryUrl}): one command and Docker on your own computer, then connect a model (an API key, or Ollama).
- [Installation guide](${installUrl}): install Lictory on a Linux server.
- [Download](${absoluteUrl(downloadPath)}): the desktop app, newest stable release.`;

function faq() {
  return `## Frequently asked questions

${faqs.map(({ question, answer }) => `### ${question}\n\n${answer}`).join("\n\n")}`;
}

/** The short index served at /llms.txt. */
export function llmsIndex() {
  const links = (guidesOnly: boolean) =>
    publicPages
      .filter(
        ({ path }) =>
          hasMarkdown(path) &&
          path !== "/agents" &&
          path.startsWith("/guides") === guidesOnly,
      )
      .map(
        ({ title, path }) => `- [${title}](${absoluteUrl(markdownPath(path))})`,
      )
      .join("\n");
  return `# ${siteName}

> Open-source (MIT), self-hosted software for teams to plan work, write together and run coding agents. No hosted plan.

## Plan a pilot

- [Read the adoption playbook first](${absoluteUrl("/agents.md")})
- [Install the Lictory skill](${repositoryUrl}/tree/main/skills/lictory)

## Install and connect

- [Try locally with Docker](${tryUrl}.md)
- [Install on Linux](${installUrl}.md)
- [Run server commands](https://docs.lictory.com/self-hosting/commands.md)
- [Connect your agent over MCP](https://docs.lictory.com/integrations/agents.md)
- [Download Lictory](${absoluteUrl(downloadPath)})
- [Documentation](https://docs.lictory.com)
- [Browse documentation by task](https://docs.lictory.com/llms.txt)
- [Source code](${repositoryUrl})

## Compare tools

${links(false)}

## Follow a guide

${links(true)}

## Optional

- [Full product overview and articles](${absoluteUrl("/llms-full.txt")})
- [Guides feed](${absoluteUrl(guidesFeedPath)})
`;
}

/** The complete overview served at /llms-full.txt. */
export function llmsFull() {
  return `${overview}

${concepts}

${stackComparison()}

${comparison()}

${faq()}

${comparisonArticles()}

${roundupArticles()}

${guideArticles()}

## Pages

${pageLinks()}

${projectLinks}
`;
}
