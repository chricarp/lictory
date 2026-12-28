import { CopyButton } from "@lictory/marketing/components/marketing/copy-button";
import {
  MarketingPage,
  PageHeading,
  Prose,
} from "@lictory/marketing/components/marketing/page";
import { markdownDocument } from "@lictory/marketing/lib/markdown";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { publicPage } from "@lictory/marketing/lib/site";

export const metadata = publicPageMetadata("/agents");

function Playbook() {
  // The playbook has one two-column decision table. The site's CommonMark
  // renderer handles the rest of the document.
  const text = markdownDocument("/agents")!.replace(/^# .*\n/, "");
  const [before, table, after] = text.split(/((?:^\|.*\|\n)+)/m);
  const rows = table!
    .trim()
    .split("\n")
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  return (
    <article>
      <h2 className="mt-16">Adoption playbook</h2>
      <Prose>{before!}</Prose>
      <div className="prose">
        <table>
          <thead>
            <tr>
              <th scope="col">{rows[0]![0]}</th>
              <th scope="col">{rows[0]![1]}</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(2).map(([need, choice]) => (
              <tr key={need}>
                <th scope="row">{need}</th>
                <td>{choice}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Prose>{after!}</Prose>
    </article>
  );
}

export default function AgentsPage() {
  const { title, description } = publicPage("/agents");
  return (
    <MarketingPage page="guide">
      <PageHeading title={title} lead={description} />
      <div className="mt-10 rounded-[14px] bg-(--site-field) p-6 sm:p-8">
        <p
          id="agent-prompt"
          className="text-lg leading-7 wrap-anywhere select-all"
        >
          Read https://lictory.com/agents.md. What should we do to set up
          Lictory in our company? Plan only. Never ask for secrets.
        </p>
        <CopyButton source="agent-prompt" className="mt-5">
          Copy prompt
        </CopyButton>
      </div>
      <Prose>{`## Install the optional skill

Run this in your project to add only the [Lictory skill](https://github.com/chricarp/lictory/tree/main/skills/lictory) for both clients.

\`\`\`sh
npx skills add chricarp/lictory --skill lictory --agent claude-code codex
\`\`\`

Start a new session. Use \`/lictory\` in Claude Code or \`$lictory\` in Codex. The skill includes the [playbook](/agents.md) below and instructions for installation, connections and recovery.

Agents can read [public docs](https://docs.lictory.com/llms.txt) as Markdown. To read your team's work, [connect a scoped agent](https://docs.lictory.com/integrations/agents). The skill grants no access.`}</Prose>
      <Playbook />
    </MarketingPage>
  );
}
