import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, ArrowUpRight } from "lucide-react";

import {
  faqs,
  harnesses,
  heroLead,
  heroTitle,
  roleTemplates,
  trustPrinciples,
} from "@lictory/marketing/components/landing/content";
import {
  AgentJobs,
  AutonomyLevels,
  LoopDiagram,
  ModuleGrid,
  StackComparison,
} from "@lictory/marketing/components/landing/factory-sections";
import { StructuredData } from "@lictory/marketing/components/landing/structured-data";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { MarketingHeader } from "@lictory/marketing/components/marketing/header";
import {
  GetStartedCta,
  InstallServerLink,
  RepositoryCta,
} from "@lictory/marketing/components/marketing/get-started-cta";
import { FactoryScene } from "@lictory/marketing/components/landing/scenes/factory-scene";
import { BranchesScene } from "@lictory/marketing/components/landing/scenes/branches-scene";
import { ReviewScene } from "@lictory/marketing/components/landing/scenes/review-scene";
import { RunnersScene } from "@lictory/marketing/components/landing/scenes/runners-scene";
import { AgentsScene } from "@lictory/marketing/components/landing/scenes/agents-scene";
import { ModelsScene } from "@lictory/marketing/components/landing/scenes/models-scene";
import { SpacesEditorScene } from "@lictory/marketing/components/landing/scenes/spaces-editor-scene";
import {
  BoardStill,
  DoneStill,
} from "@lictory/marketing/components/landing/scenes/delivery-scenes";
import { openSource } from "@lictory/marketing/lib/open-source";
import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import { shift } from "@lictory/ui/shift";
import { downloadPath, shiftPath } from "@lictory/marketing/lib/get-started";

export function Landing() {
  return (
    <div className="marketing-site min-h-dvh bg-background text-foreground">
      <MarketingHeader page="home" />
      <main id="main-content">
        <Hero />
        <Comparison />
        <Product />
        <Loop />
        <Agents />
        <Specifications />
        <Spaces />
        <Trust />
        <SelfHosted />
        <Faq />
        <FinalCta />
      </main>
      <MarketingFooter />
      <StructuredData />
    </div>
  );
}

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="hero site-width">
      <div className="hero-copy">
        <div>
          <Marker>{openSource.eyebrow}</Marker>
          <h1 id="hero-title">{heroTitle}</h1>
        </div>
        <div className="hero-side">
          <p className="hero-lead">{heroLead}</p>
          <div className="hero-actions">
            <GetStartedCta placement="hero" page="home" />
            <RepositoryCta placement="hero" page="home" />
          </div>
          <InstallServerLink
            placement="hero"
            page="home"
            className="cta-next-step"
          />
        </div>
      </div>
      <FactoryScene />
    </section>
  );
}

/** A section label in the brand accent. */
function Marker({ children }: { children: ReactNode }) {
  return <p className="marker">{children}</p>;
}

function SectionHeading({
  id,
  label,
  title,
  children,
  compact = false,
}: {
  id: string;
  label: string;
  title: ReactNode;
  children?: ReactNode;
  // Supporting sections take a smaller scale, so the main arguments lead.
  compact?: boolean;
}) {
  return (
    <div className={compact ? "section-heading compact" : "section-heading"}>
      <Marker>{label}</Marker>
      <h2 id={`${id}-title`}>{title}</h2>
      {children ? <p className="section-intro">{children}</p> : null}
    </div>
  );
}

/** Why one system: each need, in a stack of separate tools and in Lictory. */
function Comparison() {
  return (
    <section
      id="compare"
      aria-labelledby="compare-title"
      className="section site-width"
    >
      <SectionHeading
        id="compare"
        label="Why one system"
        title="One system instead of five tools and the glue between them"
      >
        Your code stays on GitHub, GitLab or Bitbucket. Everything else your
        team and its agents do happens in Lictory, under one permission check
        and one history.
      </SectionHeading>
      <StackComparison />
    </section>
  );
}

function Product() {
  return (
    <section
      id="product"
      aria-labelledby="product-title"
      className="section site-width"
    >
      <SectionHeading
        id="product"
        label="Product"
        title="Four parts, one product"
      >
        People and agents work in all four; Channels and your code host connect
        them. Use everything, only the Factory, or all but the Factory.
      </SectionHeading>
      <ModuleGrid />
    </section>
  );
}

function Loop() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-title"
      className="section site-width"
    >
      <SectionHeading
        id="how-it-works"
        label="The software factory"
        title="One loop, with a person at every gate"
      >
        Agents do the work inside each stage. A person, or evidence, moves it to
        the next.
      </SectionHeading>
      <LoopDiagram />
    </section>
  );
}

/** Agents with a job, the runners coding agents work on, and autonomy. */
function Agents() {
  return (
    <section
      id="agents"
      aria-labelledby="agents-title"
      className="section site-width"
    >
      <SectionHeading
        id="agents"
        label="Agents"
        title="Hire agents for real jobs"
      >
        Start from a role: {roleTemplates.slice(0, -1).join(", ")} or{" "}
        {roleTemplates.at(-1)}. Each comes with steering and standing
        responsibilities you can change, and answers to the person who hired it.
      </SectionHeading>
      <AgentJobs />

      <div className="factory-detail-copy runners-copy">
        <h3>Coding agents on machines you control</h3>
        <p>
          Install <code>lictory-runner</code> on a server, a laptop or a Mac
          mini. It connects out, needs no open port, and runs{" "}
          {harnesses.slice(0, -1).join(", ")} or {harnesses.at(-1)} in a
          separate worktree per session. Other agents connect over MCP.{" "}
          <Link href={`${downloadPath}#runner`} className="section-intro-link">
            Download lictory-runner
          </Link>
        </p>
      </div>
      <RunnersScene />

      <div className="open-source shift-link">
        <div>
          <h3>Only need the coding agents?</h3>
          <p>
            {shift.name} runs them on machines you own and shows the checks and
            reviews of each change. It works without Lictory, or as one of its
            runners.
          </p>
        </div>
        <Link href={shiftPath} className="source-link">
          See {shift.name} <ArrowRight aria-hidden />
        </Link>
      </div>

      <div className="factory-detail">
        <div className="factory-detail-copy">
          <h3>Choose how much runs by itself</h3>
          <p>Per project. Turning it down never strands work.</p>
        </div>
        <AutonomyLevels />
      </div>
    </section>
  );
}

function Specifications() {
  return (
    <section
      id="specifications"
      aria-labelledby="specifications-title"
      className="section site-width"
    >
      <SectionHeading
        id="specifications"
        label="Specifications"
        title="Agents build what people approved"
      >
        The approved specification is the contract agents and people work
        against. Changes happen on branches and merge only after review.
      </SectionHeading>
      <BranchesScene />

      <div className="review-stage">
        <div className="review-stage-copy">
          <h3>
            See what changed.
            <br />
            Know what you’re approving.
          </h3>
          <p>
            Every change is a revision. Approvals name the revision they cover,
            and a later change makes them stale.
          </p>
        </div>
        <ReviewScene />
      </div>

      <div className="delivery-options">
        <article>
          <BoardStill />
          <h3>Delivered in the same place</h3>
          <p>
            Stories and tasks remember the revision they came from. Boards,
            backlog, sprints or cycles, estimates and relations.
          </p>
        </article>
        <article>
          <DoneStill />
          <h3>Done on evidence</h3>
          <p>
            An item is done when its Definition of Done passes: pull request
            merged, required checks green.
          </p>
        </article>
      </div>
    </section>
  );
}

/** Lictory Spaces: pages written together live and changed through reviewed history. */
function Spaces() {
  return (
    <section
      id="spaces"
      aria-labelledby="spaces-title"
      className="section site-width"
    >
      <SectionHeading
        id="spaces"
        compact
        label="Spaces"
        title="Write down what the team and its agents know"
      >
        Runbooks, architecture notes and handbooks. Edit together live, publish
        directly or through review. Agents propose changes, people publish them.
      </SectionHeading>
      <SpacesEditorScene />
    </section>
  );
}

function Trust() {
  return (
    <section id="trust" aria-labelledby="trust-title" className="agents ink">
      <div className="site-width">
        <SectionHeading
          id="trust"
          label="Trust"
          title="Every agent answers to a person"
        >
          Every action has one permission check, whether you click it, ask Litto
          or call it over MCP. Nothing moves because text said so.
        </SectionHeading>
        <AgentsScene />
        <dl className="trust-list">
          {trustPrinciples.map(({ title, body }) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{body}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

const hostingFacts = [
  [
    "On your server",
    "One Linux server with Docker Compose and PostgreSQL. No Lictory cloud.",
  ],
  [
    "Company sign-in",
    "OpenID Connect: Okta, Microsoft Entra ID, Keycloak, Google Workspace and more.",
  ],
  [
    "Organizations kept apart",
    "Every record belongs to one organization, authorized on the server.",
  ],
  [
    "Your runners",
    "Shared or personal runners. Projects can require containers.",
  ],
] as const;

function SelfHosted() {
  return (
    <section
      id="self-hosted"
      aria-labelledby="self-hosted-title"
      className="section site-width"
    >
      <SectionHeading
        id="self-hosted"
        label="Self-hosted"
        title="Your server, your runners, your model"
      >
        Connect OpenAI, Anthropic, Google Gemini or Vertex AI, Azure OpenAI,
        Amazon Bedrock, Mistral, xAI, Groq, DeepSeek or OpenRouter, or run
        open-weight models with Ollama, vLLM, LM Studio or llama.cpp.
      </SectionHeading>
      <dl className="hosting-facts">
        {hostingFacts.map(([title, body]) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{body}</dd>
          </div>
        ))}
      </dl>
      <ModelsScene />
      <div className="model-facts">
        <div>
          <h3>One model for the instance</h3>
          <p>
            An administrator connects it once, at setup, in the admin console or
            with <code>lictory ai setup</code>. Every organization uses it.
          </p>
        </div>
        <div>
          <h3>Self-hosted means self-hosted</h3>
          <p>Content goes to your model server and nowhere else.</p>
        </div>
        <div>
          <h3>Desktop app</h3>
          <p>
            Every Lictory server you use in one window, on macOS, Windows and
            Linux.{" "}
            <Link href={downloadPath} className="section-intro-link">
              Download
            </Link>
          </p>
        </div>
      </div>
      <OpenSource />
    </section>
  );
}

function OpenSource() {
  return (
    <div
      id="open-source"
      role="region"
      aria-labelledby="open-source-title"
      className="open-source"
    >
      <div>
        <h2 id="open-source-title">Open source. Yours to shape.</h2>
        <p>
          {openSource.summary} {openSource.detail}
        </p>
      </div>
      <TrackedLink
        href={openSource.repositoryUrl}
        tracking={{ cta: "github", placement: "open_source", page: "home" }}
        className="source-link"
      >
        View on GitHub <ArrowUpRight aria-hidden />
      </TrackedLink>
    </div>
  );
}

function Faq() {
  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className="section site-width split"
    >
      <SectionHeading
        id="faq"
        compact
        label="Questions"
        title="Before you begin"
      />
      <div className="faq-list">
        {faqs.map(({ question, answer }) => (
          <details key={question}>
            <summary>
              <h3 className="faq-question">{question}</h3>
              <span aria-hidden />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section aria-labelledby="start-title" className="final-cta site-width">
      <div>
        <h2 id="start-title">Start with one rough idea</h2>
        <p>Invite the people who need to agree. Hire your first agent.</p>
      </div>
      <div>
        <div className="final-cta-actions">
          <GetStartedCta placement="final" page="home" />
          <RepositoryCta placement="final" page="home" />
        </div>
        <InstallServerLink
          placement="final"
          page="home"
          className="cta-next-step"
        />
      </div>
    </section>
  );
}
