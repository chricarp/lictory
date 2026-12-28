import type { Command } from "@lictory/core/contracts/protocol";
import {
  canonicalizeDocument,
  type PageNode,
} from "@lictory/core/spaces/document/canonical";
import {
  pageTemplateKinds,
  type PageTemplateContext,
  type PageTemplateKind,
} from "@lictory/core/spaces/template-catalog";
import { english, inLocale, tr, trc } from "@lictory/core/i18n/text";

// Starting documents for new pages: small, opinionated structures built
// from ordinary blocks, with a live work list or a decision prompt where it
// helps. A template becomes the page's first version exactly like the empty
// document it replaces; everything in it is ordinary content people edit,
// written in the language of whoever creates the page.

export {
  pageTemplateKinds,
  pageTemplates,
  type PageTemplateContext,
  type PageTemplateKind,
} from "@lictory/core/spaces/template-catalog";

type Node = PageNode;
const text = (value: string): Node[] =>
  value ? [{ type: "text", text: value }] : [];
const h = (level: 1 | 2 | 3, value: string): Node => ({
  type: "heading",
  attrs: { level },
  content: text(value),
});
const p = (value = ""): Node =>
  value ? { type: "paragraph", content: text(value) } : { type: "paragraph" };
// A prompt the author replaces: italic, so it reads as guidance.
const hint = (value: string): Node => ({
  type: "paragraph",
  content: [{ type: "text", text: value, marks: [{ type: "italic" }] }],
});
const tasks = (...values: string[]): Node => ({
  type: "taskList",
  content: values.map((v) => ({
    type: "taskItem",
    attrs: { checked: false },
    content: [p(v)],
  })),
});
const workList = (
  filter: "epic-children" | "iteration" | "referenced",
  context: PageTemplateContext,
  title?: string,
): Node[] => {
  const filterId =
    filter === "epic-children"
      ? context.epicId
      : filter === "iteration"
        ? context.iterationId
        : null;
  if (filter !== "referenced" && (!filterId || !context.projectId)) return [];
  return [
    {
      type: "workList",
      attrs: {
        projectId: context.projectId ?? null,
        filter,
        filterId: filterId ?? null,
        title: title ?? null,
      },
    },
  ];
};

// Sections start with a prompt, never an empty list: an empty bullet or
// task reads as a lone marker in the published page.
function content(kind: PageTemplateKind, context: PageTemplateContext): Node[] {
  switch (kind) {
    case "blank":
      return [p()];
    case "product-requirements":
      return [
        h(2, tr("Problem")),
        hint(tr("Who has the problem, when, and what it costs them today.")),
        h(2, tr("Goals")),
        hint(tr("The outcomes that tell us this worked, as a list.")),
        h(2, tr("Non-goals")),
        hint(tr("What this deliberately does not cover.")),
        h(2, tr("Requirements")),
        hint(
          tr(
            "Describe the expected behavior, including failure cases. Select a requirement to create a work item from it.",
          ),
        ),
        h(2, tr("Open questions")),
        hint(tr("Questions to settle before building, as tasks to tick off.")),
        ...(context.epicId
          ? [h(2, tr("Delivery")), ...workList("epic-children", context)]
          : [h(2, tr("Related work")), ...workList("referenced", context)]),
      ];
    case "design-doc":
      return [
        h(2, tr("Context")),
        hint(tr("What exists today and why it has to change.")),
        h(2, tr("Proposal")),
        hint(tr("How it will work: components, data and the main flows.")),
        h(2, tr("Alternatives considered")),
        hint(tr("Other approaches and why they were not chosen.")),
        h(2, tr("Risks and failure behavior")),
        hint(
          tr("What can go wrong, how it is detected and what happens then."),
        ),
        h(2, tr("Rollout")),
        hint(tr("How it ships safely, and how it is turned off.")),
        h(2, tr("Decisions")),
        hint(
          tr("Type / and choose Decision to show a recorded decision here."),
        ),
        ...workList("referenced", context, tr("Related work")),
      ];
    case "runbook":
      return [
        h(2, tr("When to use this runbook")),
        hint(tr("The alert, symptom or request that leads here.")),
        h(2, tr("Before you start")),
        tasks(tr("Access you need"), tr("Who to tell")),
        h(2, tr("Steps")),
        hint(tr("Numbered steps, one action each, with the command to run.")),
        h(2, tr("Verify")),
        hint(tr("How to tell that it worked.")),
        h(2, tr("Roll back")),
        hint(tr("How to undo the steps if something goes wrong.")),
        h(2, tr("Escalation")),
        hint(tr("Who to contact when this runbook does not resolve it.")),
      ];
    case "decision-record":
      return [
        h(2, tr("Status")),
        p(trc("feminine", "Proposed")),
        h(2, tr("Context")),
        hint(tr("The forces at play and the question to decide.")),
        h(2, tr("Decision")),
        hint(
          tr(
            "What we decided. Type / and choose Decision to cite a decision recorded on a work item.",
          ),
        ),
        h(2, tr("Options considered")),
        hint(tr("Each option with its main trade-off.")),
        h(2, tr("Consequences")),
        hint(tr("What becomes easier or harder because of this decision.")),
      ];
    case "retrospective":
      return [
        h(2, tr("What went well")),
        hint(tr("What to keep doing.")),
        h(2, tr("What did not go well")),
        hint(tr("What slowed the team down or surprised it.")),
        h(2, tr("What we learned")),
        hint(tr("Lessons worth remembering next time.")),
        h(2, tr("Actions")),
        hint(
          tr(
            "Actions as tasks, each with an owner. Turn one into a work item once this page is published.",
          ),
        ),
        ...workList("iteration", context, tr("Work in the sprint")),
      ];
    case "iteration-notes":
      return [
        h(2, tr("Goal")),
        context.goal?.trim()
          ? p(context.goal.trim())
          : hint(
              tr("What this sprint should achieve, in one or two sentences."),
            ),
        ...(workList("iteration", context).length
          ? [h(2, tr("Work")), ...workList("iteration", context)]
          : []),
        h(2, tr("Risks")),
        hint(
          tr(
            "What could keep the goal from being met, and what we do about it.",
          ),
        ),
        h(2, tr("Notes")),
        hint(tr("Decisions, changes of scope and anything worth remembering.")),
        h(2, tr("Retrospective")),
        h(3, tr("What went well")),
        hint(tr("What to keep doing.")),
        h(3, tr("What to change")),
        hint(tr("What to try differently next sprint.")),
        h(2, tr("Follow-ups")),
        hint(tr("Follow-ups as tasks, each with an owner.")),
      ];
  }
}

/**
 * The canonical starting document of a template. `context` points live work
 * lists at a project's epic or iteration; without it they are left out
 * (the "referenced" list needs none).
 */
export function templateDocument(
  kind: PageTemplateKind,
  context: PageTemplateContext = {},
): PageNode {
  return canonicalizeDocument({ type: "doc", content: content(kind, context) });
}

const hints = () =>
  pageTemplateKinds.flatMap((kind) =>
    content(kind, {}).flatMap(({ content: [only] = [] }) =>
      only?.text && only.marks?.length ? [only.text] : [],
    ),
  );

/**
 * Every prompt of the templates, for the editor to know one by its text. The
 * page may have been created in English or in the reader's language.
 */
export const templateHints = (): ReadonlySet<string> =>
  new Set([...hints(), ...inLocale(english, hints)]);

/** The template as `createPage`'s `content`. */
export function templatePageContent(
  kind: PageTemplateKind,
  context: PageTemplateContext = {},
): CreatePageContent {
  return templateDocument(kind, context) as CreatePageContent;
}
type CreatePageContent = NonNullable<
  Extract<Command, { type: "createPage" }>["content"]
>;
