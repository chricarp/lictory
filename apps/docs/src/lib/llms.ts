import { pageMarkdown } from "@lictory/docs/lib/markdown";
import { sections } from "@lictory/docs/lib/sections";
import { absoluteUrl, markdownPath, site } from "@lictory/docs/lib/site";

// llms.txt (https://llmstxt.org): the documentation's sections in sidebar
// order, each page linked to its Markdown version. llms-full.txt carries every
// page's Markdown in the same order.

export function llmsIndex() {
  const index = sections()
    .map(
      (section) =>
        `## ${section.title}\n\n${section.pages
          .map(
            (page) =>
              `- [${page.data.title}](${absoluteUrl(markdownPath(page.url))}): ${page.data.description}`,
          )
          .join("\n")}`,
    )
    .join("\n\n");
  return `# ${site.name}

> ${site.description}

Lictory is the open-source, self-hosted system where a company’s people and AI employees do all the work: talk, specify, plan, build, review and ship. People decide. Use Work & Spaces for discussions, specifications, planning and shared knowledge. Use the Factory to run coding agents on your machines. With both, follow one work item from proposal to merged code. Every page below is also available as Markdown at its URL with \`.md\` appended; all of them together are in [llms-full.txt](${absoluteUrl("/llms-full.txt")}).

${index}

## Optional

- [Lictory website](${site.website}/llms.txt): what Lictory is, comparisons and guides.
- [Source code](${site.repository}): the Lictory repository on GitHub.
`;
}

export async function llmsFull() {
  const documents = await Promise.all(
    sections()
      .flatMap((section) => section.pages)
      .map(pageMarkdown),
  );
  return `# ${site.name}\n\n> ${site.description}\n\n${documents.join("\n---\n\n")}`;
}
