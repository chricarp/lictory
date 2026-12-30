import { Still } from "@lictory/marketing/components/scenes/kit";
import { Dots } from "@lictory/ui/dots/dots";
import palm from "@lictory/ui/dots/palm.webp";
import palmPhone from "@lictory/ui/dots/palm-phone.webp";
import { agentPrompt } from "@lictory/marketing/components/landing/content";
import { JsonLd } from "@lictory/marketing/components/json-ld";
import { CopyButton } from "@lictory/marketing/components/marketing/copy-button";
import {
  Breadcrumbs,
  LinkList,
  MarketingPage,
  PageHeading,
  PageSection,
} from "@lictory/marketing/components/marketing/page";
import { docsUrl, repositoryUrl } from "@lictory/marketing/lib/get-started";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { publicPage } from "@lictory/marketing/lib/site";
import { publicPageStructuredData } from "@lictory/marketing/lib/structured-data";

// For people: the prompt, and what will happen. The agent reads the playbook,
// /agents.md (skills/lictory/references/adopt.md): keep the steps true to it.

export const metadata = publicPageMetadata("/agents");

const steps = [
  {
    title: "It looks first",
    body: "Your agent reads our playbook, then your repository: how you build, test and review. It asks you at most five questions.",
  },
  {
    title: "It answers with a plan",
    body: "Whether Lictory fits you, what to try first, who does what, and the exact commands. Then it stops.",
  },
  {
    title: "You approve, it sets up",
    body: "A trial on your laptop, or an installation on your server. Our playbook tells it never to ask for a password in the chat.",
  },
];

const skillCommand =
  "npx skills add chricarp/lictory --skill lictory --agent claude-code codex";

export default function AgentsPage() {
  const { title, description } = publicPage("/agents");
  return (
    <MarketingPage page="agents">
      <Breadcrumbs
        items={[{ name: "Lictory", href: "/" }, { name: "For agents" }]}
      />
      <PageHeading
        title={title}
        lead={description}
        picture={
          <div className="page-prompt">
            <div className="product-view">
              <Still name="prompt">
                <div className="s-box">
                  <p id="agent-prompt">{agentPrompt}</p>
                  <CopyButton source="agent-prompt">Copy prompt</CopyButton>
                </div>
              </Still>
            </div>
            <Dots art={palm} phone={palmPhone} first />
          </div>
        }
      />

      <section aria-label="What happens" className="page-section">
        <ol className="page-row">
          {steps.map((step) => (
            <li key={step.title}>
              <h2>{step.title}</h2>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <PageSection id="skill" title="Keep it for later" className="page-split">
        <div>
          <p className="page-lead">
            The Lictory skill gives your agent the same instructions, plus how
            to install, connect and repair Lictory. Run this in your project:
          </p>
          <div className="page-command">
            <code id="skill-command">
              {/* A line never breaks inside "--skill". */}
              {skillCommand
                .split(/(--\w+)/)
                .map((part) =>
                  part.startsWith("--") ? <span key={part}>{part}</span> : part,
                )}
            </code>
            <CopyButton source="skill-command" size="md">
              Copy command
            </CopyButton>
          </div>
          <p className="page-note">
            In a new session, call it with <code>/lictory</code> in Claude Code
            or <code>$lictory</code> in Codex. The skill gives no access to your
            Lictory.
          </p>
        </div>
      </PageSection>

      <PageSection id="read" title="What agents read" className="page-split">
        <LinkList
          links={[
            {
              href: "/agents.md",
              title: "The playbook",
              description: "The page your agent reads, in full.",
            },
            {
              href: `${docsUrl}/llms.txt`,
              title: "The documentation, as Markdown",
              description: "Every page by task.",
            },
            {
              href: `${docsUrl}/integrations/agents`,
              title: "Connect an agent to your Lictory",
              description: "Over MCP, with only the access you choose.",
            },
            {
              href: `${repositoryUrl}/tree/main/skills/lictory`,
              title: "The skill’s source",
              description: "Read it before you install it.",
            },
          ]}
        />
      </PageSection>
      <JsonLd data={publicPageStructuredData("/agents")} />
    </MarketingPage>
  );
}
