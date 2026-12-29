import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  capabilityCell,
  capabilityNote,
  capabilityRows,
  compareIndexPath,
  comparisonPath,
  comparisonReviewed,
  comparisons,
  competitorProfiles,
  factoryOnTop,
  replacements,
  type CapabilityCell,
  type Comparison,
} from "@lictory/marketing/content/comparisons";
import { guides, type Guide } from "@lictory/marketing/content/guides";
import {
  product,
  type ProductProfile,
} from "@lictory/marketing/content/products";
import {
  glanceColumns,
  glanceValue,
  roundupGroups,
  roundupMethod,
  roundupProducts,
  roundupReviewed,
  roundups,
  type Roundup,
} from "@lictory/marketing/content/roundups";
import { absoluteUrl, publicPage } from "@lictory/marketing/lib/site";

// Markdown versions of the public guides, comparisons and roundups, served at the page
// URL with `.md` appended (the llms.txt convention). AI assistants and agents
// read them without navigation, styling or scripts. They carry the same copy as
// the HTML pages, which stay canonical, and the license, hosting and pricing of
// each product in full, where a page has room for a few words.

/** The `.md` URL path of a public page that has a Markdown version. */
export function markdownPath(path: string) {
  return `${path}.md`;
}

function header(path: string, title: string, description: string) {
  return `# ${title}\n\n> ${description}\n\nCanonical URL: ${absoluteUrl(path)}`;
}

function linkList(items: ReadonlyArray<{ path: string }>) {
  return items
    .map(({ path }) => {
      const page = publicPage(path);
      return `- [${page.title}](${absoluteUrl(markdownPath(path))}): ${page.description}`;
    })
    .join("\n");
}

function guidePath(guide: Guide) {
  return `/guides/${guide.slug}`;
}

function factsTable(profiles: readonly ProductProfile[]) {
  return [
    `| | ${profiles.map((profile) => profile.name).join(" | ")} |`,
    `| --- | ${profiles.map(() => "---").join(" | ")} |`,
    `| License | ${profiles.map((profile) => profile.license).join(" | ")} |`,
    `| Hosting | ${profiles.map((profile) => profile.hosting).join(" | ")} |`,
    `| Pricing model | ${profiles.map((profile) => profile.pricing).join(" | ")} |`,
  ].join("\n");
}

function sourcesList(profiles: readonly ProductProfile[]) {
  return profiles
    .filter((profile) => profile.id !== "lictory")
    .map(
      (profile) =>
        `- ${profile.name} (checked ${profile.reviewed}): ${profile.sources
          .map((source) => `[${source.label}](${source.url})`)
          .join(", ")}`,
    )
    .join("\n");
}

/** The guide as one Markdown document, headings starting at level 1. */
export function guideMarkdown(guide: Guide) {
  return `${header(guidePath(guide), guide.headline, guide.description)}
Published: ${guide.published}. Updated: ${guide.updated}.

${guide.answer}

${guide.body.trim()}`;
}

function answer(cell: CapabilityCell) {
  const { text, detail } = capabilityCell(cell);
  return detail ? `${text} (${detail})` : text;
}

const list = (items: readonly string[]) =>
  items.map((item) => `- ${item}`).join("\n");

const questions = (faqs: Comparison["faqs"]) => `## Frequently asked questions

${faqs.map(({ question, answer }) => `### ${question}\n\n${answer}`).join("\n\n")}`;

/** The comparison as one Markdown document, headings starting at level 1. */
export function comparisonMarkdown(item: Comparison) {
  const others = competitorProfiles(item);
  const { differences, shared } = capabilityRows(item);
  const lastReviewed = comparisonReviewed(item);
  return [
    `${header(comparisonPath(item), item.headline, item.description)}
Updated: ${item.updated}.${lastReviewed ? ` Facts checked: ${lastReviewed}.` : ""}`,
    item.intro,
    `## What Lictory replaces

- **Factory** comes on top. ${factoryOnTop}
${replacements(item)
  .map(
    ({ name, does, instead, from }) =>
      `- **${name}** ${from ? `replaces ${from}` : `can also replace ${instead}`}: ${does.join("; ")}.`,
  )
  .join("\n")}`,
    `## Choose Lictory if\n\n${list(item.choose.lictory)}`,
    `## Choose ${item.competitor} if\n\n${list(item.choose.competitor)}`,
    `## What is different

| Capability | Lictory | ${item.competitor} |
| --- | --- | --- |
${[...differences, ...shared]
  .map(
    (row) =>
      `| ${row.feature} | ${answer(row.lictory)} | ${answer(row.competitor)} |`,
  )
  .join("\n")}

${capabilityNote(item)}`,
    others.length
      ? `## License, hosting and pricing\n\n${factsTable([product("lictory"), ...others])}`
      : undefined,
    ...item.differences.map(({ title, body }) => `## ${title}\n\n${body}`),
    `## When ${item.competitor} is the better fit\n\n${item.betterFit}`,
    questions(item.faqs),
    others.length ? `## Sources\n\n${sourcesList(others)}` : undefined,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The roundup as one Markdown document, headings starting at level 1. */
export function roundupMarkdown(item: Roundup) {
  const profiles = roundupProducts(item);
  const columns = item.columns.map((column) => glanceColumns[column]);
  const glance = [
    `| Tool | Best for | Watch out for | ${columns.join(" | ")} |`,
    `| --- | --- | --- | ${columns.map(() => "---").join(" | ")} |`,
    ...item.entries.map((entry) => {
      const profile = product(entry.product);
      return `| ${profile.name} | ${entry.bestFor} | ${entry.limit} | ${item.columns.map((column) => glanceValue(profile, column)).join(" | ")} |`;
    }),
  ].join("\n");
  const tools = roundupGroups(item).map(({ name, entries }) => {
    const level = name ? "###" : "##";
    const sections = entries.map((entry) => {
      const profile = product(entry.product);
      const compare = comparisons.find(
        (other) => other.product === entry.product,
      );
      return `${level} ${profile.name}

${entry.summary}

- **License:** ${profile.license}
- **Hosting:** ${profile.hosting}
- **Pricing:** ${profile.pricing}
- **Website:** ${entry.product === "lictory" ? absoluteUrl("/") : profile.website}${compare ? `\n- **Comparison:** [${compare.headline}](${absoluteUrl(markdownPath(comparisonPath(compare)))})` : ""}`;
    });
    return [name ? `## ${name}` : undefined, ...sections]
      .filter(Boolean)
      .join("\n\n");
  });
  return [
    `${header(item.path, item.headline, item.description)}
Updated: ${item.updated}. Facts checked: ${roundupReviewed(item)}.`,
    item.intro,
    item.timeline
      ? `## ${item.timeline.title}\n\n${list(item.timeline.dates.map(({ label, body }) => `**${label}:** ${body}`))}`
      : undefined,
    `## The tools side by side\n\n${glance}\n\n${roundupMethod}`,
    ...tools,
    ...item.sections.map(({ title, body }) => `## ${title}\n\n${body.trim()}`),
    questions(item.faqs),
    `## Sources\n\n${sourcesList(profiles)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function compareIndexMarkdown() {
  const { title, description } = publicPage(compareIndexPath);
  return `${header(compareIndexPath, title, description)}

## One tool

${linkList(comparisons.map((item) => ({ path: comparisonPath(item) })))}

## Several tools

${linkList(roundups)}`;
}

function guidesIndexMarkdown() {
  const { title, description } = publicPage("/guides");
  return `${header("/guides", title, description)}

${linkList(guides.map((guide) => ({ path: guidePath(guide) })))}`;
}

const documents = new Map<string, () => string>([
  [
    "/agents",
    () =>
      readFileSync(
        resolve(
          dirname(fileURLToPath(import.meta.url)),
          "../../../../skills/lictory/references/adopt.md",
        ),
        "utf8",
      ).trimEnd(),
  ],
  ["/guides", guidesIndexMarkdown],
  ...guides.map(
    (guide) =>
      [
        guidePath(guide),
        () =>
          `${guideMarkdown(guide)}\n\n## More guides\n\n${linkList(
            guides
              .filter((other) => other.slug !== guide.slug)
              .map((other) => ({ path: guidePath(other) })),
          )}`,
      ] as const,
  ),
  [compareIndexPath, compareIndexMarkdown],
  ...comparisons.map(
    (item) => [comparisonPath(item), () => comparisonMarkdown(item)] as const,
  ),
  ...roundups.map((item) => [item.path, () => roundupMarkdown(item)] as const),
]);

/** Links between pages become absolute, to the Markdown version if there is one. */
export function absoluteLinks(markdown: string) {
  return markdown.replace(
    /\]\((\/[^)#\s]*)/g,
    (_, path: string) =>
      `](${absoluteUrl(hasMarkdown(path) ? markdownPath(path) : path)}`,
  );
}

/** Public pages that have a Markdown version. */
export const markdownPages: readonly string[] = [...documents.keys()];

export function hasMarkdown(path: string) {
  return documents.has(path);
}

export function markdownDocument(path: string) {
  const document = documents.get(path);
  return document ? `${absoluteLinks(document())}\n` : undefined;
}

/** Nests a document under a parent heading by demoting every heading. */
export function demoteHeadings(markdown: string, levels: number) {
  return markdown.replace(
    /^(#{1,6}) /gm,
    (_, hashes: string) =>
      `${"#".repeat(Math.min(hashes.length + levels, 6))} `,
  );
}
