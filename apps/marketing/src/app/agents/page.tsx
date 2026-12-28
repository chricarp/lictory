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
  const prose =
    "wrap-anywhere [&_pre]:mt-5 [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-4 [&_pre]:whitespace-pre-wrap";
  return (
    <article>
      <h2 className="mt-14 text-3xl font-semibold">Adoption playbook</h2>
      <Prose className={prose}>{before!}</Prose>
      <table className="mt-6 w-full table-fixed text-left text-sm leading-6 wrap-anywhere [&_td]:py-3 [&_th]:py-3 [&_th]:pr-4 [&_th]:font-medium [&_tr]:border-b [&_tr]:align-top">
        <thead>
          <tr>
            <th className="w-1/3" scope="col">
              {rows[0]![0]}
            </th>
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
      <Prose className={prose}>{after!}</Prose>
    </article>
  );
}

export default function AgentsPage() {
  const { title, description } = publicPage("/agents");
  return (
    <MarketingPage page="guide">
      <PageHeading title={title} lead={description} />
      <div className="my-8 rounded-xl bg-muted p-5 sm:p-7">
        <p
          data-agent-prompt
          className="text-lg leading-7 wrap-anywhere select-all"
        >
          Read https://lictory.com/agents.md. What should we do to set up
          Lictory in our company? Plan only. Never ask for secrets.
        </p>
        <button
          type="button"
          data-copy-prompt
          aria-live="polite"
          className="mt-5 cursor-pointer rounded-lg bg-foreground px-4 py-3 text-sm font-medium text-background"
        >
          Copy prompt
        </button>
      </div>
      <Prose className="wrap-anywhere [&_pre]:mt-4 [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-4 [&_pre]:whitespace-pre-wrap">{`## Install the optional skill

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
