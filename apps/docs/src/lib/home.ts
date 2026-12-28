import { sections } from "@lictory/docs/lib/sections";
import type { SceneName } from "@lictory/ui/scenes/scene";

// The home page's words, shared by the page (components/home.tsx) and its
// Markdown twin.

export const starts: {
  title: string;
  text: string;
  href: string;
  scene: SceneName;
}[] = [
  {
    title: "Try it",
    text: "One Docker command on your computer.",
    href: "/self-hosting/try",
    scene: "agent-setup",
  },
  {
    title: "Install it",
    text: "On a Linux server, for your team.",
    href: "/self-hosting/install",
    scene: "host",
  },
  {
    title: "Give an agent a task",
    text: "Watch it work, then review the pull request.",
    href: "/getting-started/factory",
    scene: "build",
  },
  {
    title: "Write a specification",
    text: "Agree on the change before anyone builds it.",
    href: "/getting-started/work",
    scene: "write",
  },
];

export const agentPrompt =
  "Read https://lictory.com/agents.md. What should we do to set up Lictory in our company?";

/** Every page but the home page, by sidebar group. */
export function contents() {
  return sections().map(({ title, pages }) => ({
    title: title === "Start here" ? "Start" : title,
    pages: pages.filter(({ url }) => url !== "/"),
  }));
}

export function homeMarkdown() {
  return [
    starts
      .map(({ title, href, text }) => `- [${title}](${href}): ${text}`)
      .join("\n"),
    `To let a coding agent plan it with you, paste this into Claude Code, Codex or another one:\n\n> ${agentPrompt}`,
    ...contents().map(
      ({ title, pages }) =>
        `## ${title}\n\n${pages.map(({ url, data }) => `- [${data.title}](${url}): ${data.description}`).join("\n")}`,
    ),
  ].join("\n\n");
}
