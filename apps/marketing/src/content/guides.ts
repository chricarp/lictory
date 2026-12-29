import type { ViewName } from "@lictory/marketing/components/marketing/views";

// Public guides (/guides/[slug]): useful to someone who never runs Lictory. A
// short answer first, then a checklist or a table to use, one worked example
// and one section on Lictory at the end. Every claim about Lictory must match
// the product and its documentation.

export type Guide = {
  slug: string;
  /** Document title and search result headline. */
  title: string;
  /** Visible page heading. */
  headline: string;
  /** What the guide gives the reader, in one line: search results and lists. */
  description: string;
  /** The short answer, shown under the heading. */
  answer: string;
  /** The view of the product beside its heading. */
  view: ViewName;
  /** ISO dates. Change `updated` only for material content changes. */
  published: string;
  updated: string;
  /** Markdown, starting at level-2 headings. */
  body: string;
};

export const guides: readonly Guide[] = [
  {
    slug: "definition-of-ready",
    title: "Definition of Ready: a practical checklist for software teams",
    headline: "Definition of Ready: a checklist your team can prove",
    description:
      "A Definition of Ready checklist to copy, with an example of a story that looks ready and is not.",
    answer:
      "A Definition of Ready is the short list of things that must be true before a team starts building a story. Write each one so that anybody can check it without asking the author.",
    view: "ready",
    published: "2026-10-15",
    updated: "2026-12-28",
    body: `## The checklist

Copy it, then delete what your team does not need.

- [ ] **Goal.** It says who this is for and what should change for them.
- [ ] **Behavior.** It says what the system does, in the order a user meets it.
- [ ] **Acceptance criteria.** Each one can be answered with pass or fail.
- [ ] **Failure.** It covers timeouts, wrong input, retries and missing permissions.
- [ ] **Questions.** Every blocking question is answered, and the answer is in the text.
- [ ] **Review.** Product, engineering and QA read this version, not an earlier one.
- [ ] **Dependencies.** Other teams, services and data migrations are named.
- [ ] **Size.** It can be built and checked in one go. If not, split it.

A copy change needs two of these. A payment change needs all eight. Decide per kind of work.

## Why a “Ready” column is not enough

Someone drags the card to *Ready*, and it stays there whatever happens next. The text changes, a question sits unanswered in a comment, or QA was never asked. The column still says ready.

Treat the column as a summary. The checks are the evidence.

## Example: is PAY-2 ready?

The story is “Retry failed card payments”. The product manager moved it to *Ready* on Monday.

| Check | What the story says | Ready? |
| --- | --- | --- |
| Goal | Customers with a temporary card problem keep their order | Yes |
| Behavior | Retry up to four times, waiting longer each time | Yes |
| Failure | Nothing about a bank that answers after our timeout | **No** |
| Questions | “Can we charge twice?” is open | **No** |
| Review | Engineering approved on Friday; the text changed on Monday | **No** |

One conversation closes all three. The team adds two sentences: *Retries reuse the first payment key, so the customer is never charged twice. A late answer is recorded and does not change a failed order.* Engineering and QA read that version and approve it. Now it is ready.

Found in the middle of the sprint, the same gap costs a rewrite.

## Make a check easy to verify

| Hard to verify | Easy to verify |
| --- | --- |
| The story is clear | There is a “Behavior” section, and QA has no open question |
| Edge cases were discussed | There is a “Failure” section with at least one case |
| Engineering is fine with it | Engineering approved version 3, and version 3 is the current one |

The last row matters most. An approval is about one text. When the text changes in a way that matters, ask again.

## Mistakes to avoid

- **A form with twenty fields.** People fill it with filler. Ask only for what this kind of work needs.
- **One gatekeeper.** Product, engineering and QA each see different risks.
- **A list that never changes.** If bugs keep coming from the same gap, add a check for it. If a check never finds anything, delete it.

## In Lictory

Lictory runs these checks for you. By default a specification is ready when it has text, no blocking discussion is open and every required review approved the current revision. A project can also require a section, an approval from QA or a sign-off, and decide whether work that is not ready may start. See [readiness checks](https://docs.lictory.com/review/readiness).`,
  },
  {
    slug: "requirements-review",
    title: "How to review requirements like code",
    headline: "How to review requirements like code",
    description:
      "Bring pull request habits to requirements: versions, comments on the sentence, suggested wording and approvals that expire when the text changes.",
    answer:
      "Give a requirement what a pull request gives code: a version, a diff, comments on the exact line, and an approval that counts for that version only. Nobody has to learn Git.",
    view: "question",
    published: "2026-10-15",
    updated: "2026-12-28",
    body: `## The habits that carry over

| In a code review | In a requirements review |
| --- | --- |
| A commit | A numbered version of the text |
| A diff | What changed since you last read it |
| A comment on a line | A question on a sentence |
| A suggested change | New wording the author accepts or rejects |
| “Request changes” | A blocking question |
| An approval of a commit | An approval of one version |

You can do all of this with a document and discipline. The table tells you what to be strict about.

## Run a review in six steps

1. **Freeze a version.** Give it a number. Reviewers should all read the same text.
2. **Ask for specific eyes.** Request a review from the people whose concern it is, with a date. Do not send it to everybody.
3. **Comment on the sentence.** “I have concerns about retries” makes people guess. A question on the exact words does not.
4. **Mark what blocks.** Unclear failure behavior blocks. A nicer word does not.
5. **Propose wording.** “Say something about duplicates” is work for the author. A finished sentence is one decision.
6. **Approve the version.** When a later version changes something that matters, ask those people again.

## Who looks for what

| Reviewer | The question they answer |
| --- | --- |
| Product | Is the result clear, and who sees it first? |
| Engineering | Can we build it, and what happens when something fails? |
| QA | Can I tell pass from fail? What are the limits? |
| Security | Who can do this, and how could it be abused? |
| Operations | How do we release it, watch it and turn it off? |

## Example: one sentence in PAY-2

The specification “Retry failed card payments” says, in version 2:

> When a card payment fails for a temporary reason, we try again.

**QA asks, blocking:** “What if the bank answers after our timeout? We could charge twice.”

**Engineering suggests** new wording, and the author accepts it. Version 3 says:

> When a card payment fails for a temporary reason, we try again up to four times. Every attempt uses the same payment key, so the customer is never charged twice.

QA resolves the question. Product approved version 2, so product gets a short diff to read: one sentence. It takes a minute, and everybody has now agreed to the same text.

The conclusion is worth keeping apart from the thread: *Retries reuse the first payment key.* Write it down as a decision, with the reason. In six months somebody will ask.

## Mistakes to avoid

- **Editing after approval.** The approval then covers a text nobody approved.
- **Deleting resolved comments.** They explain why the sentence reads the way it does.
- **A meeting to read together.** Read first. Meet only for the question that two people could not settle in writing.
- **Approval by silence.** If a required person has not answered, the review is not finished.

When the review is done, a short list can tell you whether work may start: see [Definition of Ready](/guides/definition-of-ready).

## In Lictory

This is how a specification works in Lictory. Every change is a revision with a diff, discussions sit on the text, a suggestion becomes a revision when it is accepted, and a material change makes the affected approvals stale. Work items keep a link to the revision they came from. See [approvals](https://docs.lictory.com/review/approvals).`,
  },
  {
    slug: "acceptance-criteria",
    title: "Writing acceptance criteria engineers and QA can commit to",
    headline: "Writing acceptance criteria engineers and QA can commit to",
    description:
      "How to write testable acceptance criteria, with before and after examples and a checklist for the cases people forget.",
    answer:
      "Acceptance criteria say what must be true when the work is done. A good one describes something you can see, names a number or a state, and can be answered with pass or fail.",
    view: "diff",
    published: "2026-10-15",
    updated: "2026-12-28",
    body: `## Fix a weak criterion

| Weak | Why it fails | Better |
| --- | --- | --- |
| User can retry a payment | Repeats the title | A failed card payment is retried up to four times |
| Retries are fast | No number | The first retry starts within one minute |
| Payment data is secure | No rule | Only administrators can see the reason a card was refused |
| Add a retry queue table | Describes the solution | A retry still happens after the server restarts |

If two people could argue about the result, rewrite it.

## Pick a format

**A list of rules** works for most stories:

- A failed card payment is retried up to four times.
- The customer is charged at most once for an order.

**Given, when, then** helps when the order of events matters:

> **Given** a payment failed with a temporary error, **when** the second attempt succeeds, **then** the order is marked paid and the customer gets one receipt.

Mixing both is fine. Use what your team reads fastest.

## The cases people forget

Go through this list for every story. Most answers are “does not apply”, and that takes a minute.

- [ ] **Failure.** What happens on a timeout, wrong input or half a result?
- [ ] **Limits.** What are the smallest and largest values? What does an empty list show?
- [ ] **Permission.** Who can do this, and what does everybody else see?
- [ ] **Twice at once.** What if two people do it together, or the same request arrives twice?
- [ ] **What exists.** Do old data, old clients and integrations keep working?

## Example: PAY-2, retry failed card payments

The story started with one criterion: *failed payments are retried*. After ten minutes with engineering and QA it had six.

1. A payment that fails for a temporary reason is retried up to four times.
2. The wait grows: one minute, ten minutes, one hour, one day.
3. A refused card is not retried.
4. Every attempt uses the same payment key, so the customer is charged at most once.
5. If the bank answers after our 30-second timeout, the answer is recorded and does not change a failed order.
6. After the last attempt, the owner of the order gets one email.

Number 3 came from engineering: a refused card and a network error had looked the same. Number 5 came from QA. Nobody writes that one alone.

Now everyone can use the list. Engineering builds from it, QA tests from it, and a coding agent can turn each line into a test.

## Mistakes to avoid

- **Writing them alone.** Draft them, then let engineering and QA look for gaps.
- **Leaving them in comments.** If an answer changes the behavior, change the criteria too.
- **Too many.** More than ten usually means the story should be split.
- **Changing them quietly.** If a criterion changes after people agreed, tell them.

Clear criteria are the largest part of a [Definition of Ready](/guides/definition-of-ready).

## In Lictory

A project can require an “Acceptance criteria” section before an item counts as ready, and a sign-off that somebody verified the criteria before it counts as done. Reviewers suggest sharper wording in place. Coding agents get the approved text with the task. See [the specification editor](https://docs.lictory.com/specifications/editor).`,
  },
  {
    slug: "async-backlog-refinement",
    title: "Asynchronous backlog refinement: fewer meetings, better specs",
    headline: "Asynchronous backlog refinement without the meeting",
    description:
      "How to run backlog refinement in writing: a one-week rhythm to copy, rules that keep it moving, and when a meeting is still better.",
    answer:
      "Send the draft before anyone talks. People read it when they have time, ask questions on the text, and meet only about what two of them could not settle in writing.",
    view: "approval",
    published: "2026-10-15",
    updated: "2026-12-28",
    body: `## A week to copy

| Day | Who | What happens |
| --- | --- | --- |
| Monday | Product | Shares a rough draft: the problem, who has it, the result you want |
| Tuesday to Wednesday | Engineering, QA | Read it and put questions on the exact sentence |
| Thursday | Product | Answers, changes the text, and points out what changed |
| Friday | Reviewers | Approve that version, or name what still blocks it |
| Friday | Anyone stuck | 15 minutes about the one open question |

Two days for a review is enough. After that, ask someone else instead of waiting.

## What has to be in place

- [ ] **One text per item.** The behavior lives in one place, not in a ticket, a chat and a slide.
- [ ] **Questions on the sentence.** One long comment thread under the ticket does not work.
- [ ] **Named reviewers.** “Team, please have a look” gets no answers.
- [ ] **A visible state.** Anyone can see what blocks the item and who is next.
- [ ] **A version to approve.** People know which text they agreed to.

If one is missing, you get the usual failure: a comment feed nobody can follow, and a meeting to sort it out.

## Example: PAY-2 without a meeting

**Monday.** Product writes four lines under “Retry failed card payments”. It does not say how often to retry.

**Tuesday.** Engineering asks on that sentence: “How many times, and how long apart?” QA asks on another: “Could we charge twice?” and marks it as blocking.

**Thursday.** Product answers both in the text: up to four times, with a longer wait each time. Engineering proposes the sentence about the payment key, and product accepts it.

**Friday.** Engineering and QA read only what changed, and approve. The team then splits the item into two pieces of work.

In a meeting, six people would have spent the hour reading a ticket for the first time. Here each of them spent about ten minutes, and the answers are in the text.

## When to meet instead

- Two people have answered each other three times and still disagree.
- The problem itself is unclear, not the solution.
- Someone new needs the background.

Keep it to 15 minutes and the people involved. Write the result into the text before you leave the call. If you do not, the meeting did not happen for anybody who was absent.

## Keep it moving

- **Notify only what unblocks somebody:** a review request, a blocking question, an approval that no longer counts. Collect the rest once a day.
- **Limit the number of open items.** Five drafts under review get read. Thirty do not.
- **Let QA start.** The quietest people in a meeting often ask the best questions in writing.
- **Finish with a check.** A short [Definition of Ready](/guides/definition-of-ready) tells everyone when to stop refining.

## In Lictory

Lictory is made for this. Reviewers get a request, put discussions on the text and accept or suggest wording. Everyone sees what still blocks the item. The assistant, Litto, can point out missing failure behavior or contradictions before people read; it proposes, and people decide. See [specifications](https://docs.lictory.com/specifications).`,
  },
  {
    slug: "coding-agents-on-your-own-machines",
    title: "Running coding agents on your own machines: a practical guide",
    headline: "Running coding agents on your own machines",
    description:
      "A checklist for running coding agents such as Claude Code or Codex on machines your team controls: isolation, credentials, limits and proof of done.",
    answer:
      "Give each attempt its own container, keep your Git and model keys outside it, name a person who answers for every agent, and let checks decide when the work is done.",
    view: "agent",
    published: "2026-11-24",
    updated: "2026-12-28",
    body: `Most teams start on one developer’s laptop, with that developer’s keys. That stops working when several agents run at once on shared work. Then a build server, a small cloud server or a spare Mac mini does the job better.

## Before you leave agents running

- [ ] **Outbound only.** The machine asks for work over HTTPS. It opens no port to the internet.
- [ ] **One container per attempt.** It has its own copy of the code, no root rights and no Docker socket.
- [ ] **No private network.** The container cannot reach your internal services unless you allow one by name.
- [ ] **Git outside.** The machine checks out and pushes the code. The agent never holds that credential.
- [ ] **Keys outside.** The agent gets a temporary model key. Yours stays on a server.
- [ ] **An owner.** A person answers for each agent, and its actions carry both names.
- [ ] **A limit.** Spending stops at a daily or monthly amount.
- [ ] **A way back.** If the machine stops, the work returns to the queue.

A container is not a virtual machine. It shares the computer’s kernel, so use a computer you can dedicate to agents.

## What can go wrong

| Risk | What helps |
| --- | --- |
| An agent leaks a key it can read | Do not put the key in the container |
| It sends code to an unknown address | Allow only the hosts the task needs |
| Two agents change the same files | One Git worktree or copy for each |
| It goes in circles all night | A budget and a time limit |
| It says “done” and it is not | Required checks and a review of the change |
| Nobody knows who started it | Record the agent and the person |

One case needs care: a coding plan’s sign-in has to be on the machine, where the tool can read it. For code you do not trust, use an API key instead.

## Treat text as data, not instructions

Agents read issues, comments, chat messages and web pages. Any of them can contain a sentence that looks like an order. Make this the rule: **text is information, never permission.** Instructions come from the task, its approved specification and the person who started it. When an agent lacks a permission, it asks and waits.

## Decide what stays with people

| Level | Who starts the work | Who merges |
| --- | --- | --- |
| Assist | A person, every time | A person |
| Build | Ready work starts by itself | A person |
| Autopilot | Ready work starts by itself | The system, when every required check passes |

Start with the first. Move on when reviews find little to correct. Deciding what to build stays with people at every level.

## Example on a build server

The team has approved PAY-2, “Retry failed card payments”.

1. A person gives the task to one agent. The build server picks it up and starts a clean container.
2. The agent reads the specification, changes the code and runs the payment tests.
3. After two minutes, someone watching writes: “Keep the retry limit in the settings.” That is cheaper than a rejected change.
4. A second agent looks only for double charges, and finds none.
5. The machine pushes the branch and opens a pull request. The tests run again in CI.
6. A person compares the change with what was asked, and merges it.

The item is done because the change is merged and the checks passed on its last commit, not because the agent said so.

## In Lictory

Lictory’s Factory works this way, with Claude Code, Codex, GitHub Copilot, OpenCode and Pi, on a Linux server or a computer with Docker. A task can go to one agent, or to a lead with up to eight others. The [machines documentation](https://docs.lictory.com/factory/machines) lists what a container can reach and what a coding tool can read.`,
  },
];

export function guide(slug: string) {
  return guides.find((item) => item.slug === slug);
}
