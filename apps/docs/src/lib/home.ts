import { sections } from "@lictory/docs/lib/sections";

// The home page's words, shared by the page (components/home.tsx), its
// Markdown twin and the page for a wrong address.

export const starts = [
  { title: "Try Lictory", href: "/self-hosting/try" },
  { title: "Get started", href: "/getting-started" },
];

/** The first link of each is the one a phone shows. */
export const parts = [
  {
    title: "Work",
    links: [
      { title: "Write a specification", href: "/specifications" },
      { title: "Plan a sprint", href: "/delivery/iterations" },
    ],
  },
  {
    title: "Spaces",
    links: [
      { title: "Write a page together", href: "/spaces/editing" },
      { title: "Review a page change", href: "/spaces/branches" },
    ],
  },
  {
    title: "Channels",
    links: [
      { title: "Start a conversation", href: "/channels" },
      {
        title: "Turn a message into work",
        href: "/channels#promote-a-message",
      },
    ],
  },
  {
    title: "Factory",
    links: [
      { title: "Give an agent a task", href: "/getting-started/factory" },
      { title: "Connect a machine", href: "/factory/machines" },
    ],
  },
] as const;

export const agentPrompt =
  "Read https://lictory.com/agents.md. What should we do to set up Lictory in our company?";

/**
 * Every page but the home page, by sidebar group. The MCP tools' page lists
 * its own.
 */
export function contents() {
  return sections().map(({ title, pages }) => ({
    title: title === "Start here" ? "Start" : title,
    pages: pages.filter(
      ({ url }) => url !== "/" && !url.startsWith("/reference/mcp/"),
    ),
  }));
}

const link = ({ title, href }: { title: string; href: string }) =>
  `[${title}](${href})`;

export function homeMarkdown() {
  return [
    [
      ...starts.map((start) => `- ${link(start)}`),
      ...parts.map(
        ({ title, links }) => `- ${title}: ${links.map(link).join(", ")}`,
      ),
    ].join("\n"),
    `To let a coding agent plan it with you, paste this into Claude Code, Codex or another one:\n\n> ${agentPrompt}`,
    ...contents().map(
      ({ title, pages }) =>
        `## ${title}\n\n${pages.map(({ url, data }) => `- [${data.title}](${url}): ${data.description}`).join("\n")}`,
    ),
  ].join("\n\n");
}
