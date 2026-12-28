import { pageMarkdown } from "@lictory/docs/lib/markdown";
import { sections } from "@lictory/docs/lib/sections";
import { absoluteUrl, markdownPath, site } from "@lictory/docs/lib/site";

const introduction = `# ${site.name}

> Lictory is MIT-licensed and self-hosted only. Start with one project, using Factory for coding agents, Work & Spaces for planning and documentation, or both.

- [Read the adoption playbook first](${site.website}/agents.md)
- [Install the Lictory skill](${site.repository}/tree/main/skills/lictory)`;

// Keep the short index navigable even as the generated tool catalog grows.
export function llmsIndex() {
  const index = sections()
    .map(
      ({ title, pages }) =>
        `## ${title}\n\n${pages
          .filter((page) => !page.url.startsWith("/reference/mcp/"))
          .map(
            (page) =>
              `- [${page.data.title}](${absoluteUrl(markdownPath(page.url))})`,
          )
          .join("\n")}`,
    )
    .join("\n\n");
  return `${introduction}

${index}

## Optional

- [Read by section, including MCP schemas](${absoluteUrl("/llms-full.txt")})
- [Product comparisons and guides](${site.website}/llms.txt)
- [Source code](${site.repository})
`;
}

type Bundle = { name: string; title: string; text: string };

// Split only at page boundaries. The generated schemas have their own
// download and never inflate the general reference.
async function buildBundles() {
  const bundles: Bundle[] = [];
  const mcp: Bundle = {
    name: "mcp.txt",
    title: "MCP tool reference",
    text: "",
  };
  for (const { title, pages } of sections()) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    let part = 0;
    let current: Bundle | undefined;
    for (const page of pages) {
      const markdown = await pageMarkdown(page);
      if (
        page.url === "/reference/mcp" ||
        page.url.startsWith("/reference/mcp/")
      ) {
        mcp.text += (mcp.text ? "\n---\n\n" : "") + markdown;
        continue;
      }
      if (!current || Buffer.byteLength(current.text + markdown) + 6 > 60_000) {
        part++;
        current = {
          name: `${slug}${part === 1 ? "" : `-${part}`}.txt`,
          title: part === 1 ? title : `${title} (part ${part})`,
          text: "",
        };
        bundles.push(current);
      }
      current.text += (current.text ? "\n---\n\n" : "") + markdown;
    }
  }
  return [...bundles, mcp];
}

let cached: Promise<Bundle[]> | undefined;
export function llmsBundles() {
  cached ??= buildBundles();
  return cached;
}

export async function llmsFull() {
  const bundles = await llmsBundles();
  return `${introduction}

## Documentation bundles

Read the section you need or [choose individual pages](${absoluteUrl("/llms.txt")}). Each document names its canonical URL.

${bundles.map(({ name, title, text }) => `- [${title}](${absoluteUrl(`/llms/${name}`)}) (${Math.ceil(Buffer.byteLength(text) / 1000)} KB)`).join("\n")}
`;
}
