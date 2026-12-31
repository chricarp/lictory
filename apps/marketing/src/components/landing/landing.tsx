import {
  CircleCheck,
  CircleDashed,
  CirclePlay,
  GitPullRequest,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";

import "./landing.css";
import { Dots } from "@lictory/ui/dots/dots";
import end from "@lictory/ui/dots/end.webp";
import endPhone from "@lictory/ui/dots/end-phone.webp";
import mark from "@lictory/ui/dots/mark.webp";
import markPhone from "@lictory/ui/dots/mark-phone.webp";
import offer from "@lictory/ui/dots/offer.webp";
import offerPhone from "@lictory/ui/dots/offer-phone.webp";
import point from "@lictory/ui/dots/point.webp";
import pointPhone from "@lictory/ui/dots/point-phone.webp";
import riverBend from "@lictory/ui/dots/river-bend.webp";
import riverEnd from "@lictory/ui/dots/river-end.webp";
import riverLoop from "@lictory/ui/dots/river-loop.webp";
import riverLoopPhone from "@lictory/ui/dots/river-loop-phone.webp";
import riverStart from "@lictory/ui/dots/river-start.webp";
import riverStartPhone from "@lictory/ui/dots/river-start-phone.webp";
import riverWave from "@lictory/ui/dots/river-wave.webp";
import server from "@lictory/ui/dots/server.webp";
import serverPhone from "@lictory/ui/dots/server-phone.webp";
import {
  agentPrompt,
  codingTools,
  factoryLead,
  faqs,
  headline,
  heroLead,
} from "@lictory/marketing/components/landing/content";
import { Deck, Products } from "@lictory/marketing/components/scenes/products";
import { Forge, ForgeTag } from "@lictory/marketing/components/scenes/forge";
import {
  PullRequest,
  Workspace,
} from "@lictory/marketing/components/scenes/code";
import { Thread } from "@lictory/marketing/components/scenes/channels";
import {
  SpecificationScene,
  SpecificationTag,
} from "@lictory/marketing/components/scenes/specification";
import { StructuredData } from "@lictory/marketing/components/landing/structured-data";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { CopyButton } from "@lictory/marketing/components/marketing/copy-button";
import {
  GetStartedCta,
  RepositoryCta,
} from "@lictory/marketing/components/marketing/get-started-cta";
import {
  CobaltHeader,
  MarketingHeader,
} from "@lictory/marketing/components/marketing/header";
import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import {
  installCommand,
  installLabel,
  installUrl,
  tryCommand,
  tryUrl,
} from "@lictory/marketing/lib/get-started";

export function Landing() {
  return (
    <>
      <MarketingHeader page="home" />
      <main id="main-content" className="home">
        <Hero />
        <section
          id="product"
          data-field="blue"
          aria-labelledby="product-heading"
        >
          <div className="site-width">
            <div className="home-intro">
              <h2 className="site-display" id="product-heading">
                Three tools in one.
                <br />
                Agents on top.
              </h2>
              <p>
                Chat, pages, specifications and code stay linked. Your team
                manages one set of permissions, and agents read the same
                context.
              </p>
            </div>
            <Products />
          </div>
          <CobaltHeader page="home" />
        </section>
        <Story />
        <Factory />
        <Setup />
        <section
          aria-labelledby="end-title"
          data-field="blue"
          className="home-end"
        >
          <div className="site-width">
            <div className="end-copy">
              <h2 id="end-title" className="site-display">
                Start with a task.
              </h2>
              <Actions placement="final" />
              <RepositoryCta
                page="home"
                placement="final"
                label="View on GitHub"
              />
            </div>
            <div className="end-hand">
              <Dots art={end} phone={endPhone} />
              <Dots art={mark} phone={markPhone} />
            </div>
          </div>
          <CobaltHeader page="home" />
        </section>
      </main>
      <MarketingFooter cobaltPage="home" />
      <StructuredData />
    </>
  );
}

function Actions({ placement }: { placement: "hero" | "final" }) {
  return (
    <div className="site-actions">
      <GetStartedCta page="home" placement={placement} />
      <CopyButton source="agent-prompt" variant="secondary">
        Copy prompt for your agent
      </CopyButton>
    </div>
  );
}

function Hero() {
  const [first, second, third, emphasis] = headline;
  return (
    <section className="hero-field site-width" aria-labelledby="hero-title">
      <div className="home-hero">
        <h1 className="site-display" id="hero-title">
          {first} <br />
          {second} <br />
          {third} <em>{emphasis}</em>
        </h1>
        <p>{heroLead}</p>
        <Actions placement="hero" />
        <Deck />
      </div>
    </section>
  );
}

const stages = {
  proposal: { status: "Proposal", icon: CircleDashed, river: riverStart },
  specification: { status: "Ready", icon: CircleCheck, river: riverLoop },
  agent: { status: "In progress", icon: CirclePlay, river: riverBend },
  merge: { status: "Ready to merge", icon: GitPullRequest, river: riverWave },
  done: { status: "Done", icon: CircleCheck, river: riverEnd },
};

function Moment({
  stage,
  title,
  body,
  description,
  tag,
  children,
}: {
  stage: keyof typeof stages;
  title: ReactNode;
  body: string;
  description: string;
  /** For a scene that plays: its label, which changes with it. */
  tag?: ReactNode;
  children: ReactNode;
}) {
  const { status, icon: Icon, river } = stages[stage];
  const first = stage === "proposal";
  const Heading = first ? "h2" : "h3";
  return (
    <section className={`moment ${stage}`}>
      <div className="moment-copy">
        <Heading
          className="site-display"
          id={first ? "story-title" : undefined}
        >
          {title}
        </Heading>
        <p>{body}</p>
        {first && <Dots art={point} phone={pointPhone} className="point" />}
        <Dots
          art={river}
          phone={first ? riverStartPhone : riverLoopPhone}
          className="river"
        />
      </div>
      <div
        className="product-view"
        role="img"
        aria-label={`BIL-42, ${status}. ${description}`}
      >
        {children}
        {tag ?? (
          <div className="story-tag">
            <Icon />
            <code>BIL-42</code> {status}
          </div>
        )}
      </div>
      {tag && (
        <button
          type="button"
          className="scene-button"
          data-scene-button={
            stage === "agent" ? "Forge asks" : "“A few” becomes three"
          }
          hidden
        >
          <Pause />
          <Play />
          <RotateCcw />
        </button>
      )}
      {stage === "done" && (
        <Dots art={offer} phone={offerPhone} className="offer" />
      )}
    </section>
  );
}

function Story() {
  return (
    <section id="story" className="site-width" aria-labelledby="story-title">
      <div className="moments">
        <Moment
          stage="proposal"
          title={
            <>
              From a message
              <br />
              to a pull request.
            </>
          }
          body="Dev turns Lena’s message into a proposal. The thread links to it."
          description="In #payments, Lena asks if failed payments can be retried automatically."
        >
          <Thread />
        </Moment>
        <Moment
          stage="specification"
          tag={<SpecificationTag />}
          title="“A few” becomes three."
          body="Lena asks how many, and suggests three. Dev approves for Engineering, Lena for QA."
          description="Lena asks how many “a few” is and suggests three, because the bank blocks a card after the fourth attempt. Dev accepts the change and approves revision 3, then Lena approves it."
        >
          <SpecificationScene />
        </Moment>
        <Moment
          stage="agent"
          tag={<ForgeTag />}
          title={
            <>
              Forge asks <span>instead of guessing.</span>
            </>
          }
          body="Tester and Reviewer help Forge on the team’s machine. Dev tells Forge which failures to retry."
          description="Forge asks about a card reported stolen. Dev says to retry only temporary failures. Forge adds a test."
        >
          <Forge />
        </Moment>
        <Moment
          stage="merge"
          title="A person merges."
          body="Dev checks the change from one try to three. Once the tests pass and Lena approves, Dev can merge."
          description="Pull request #128 is ready for Dev to merge. The checks passed, Lena approved and there are no conflicts."
        >
          <PullRequest />
        </Moment>
        <Moment
          stage="done"
          title="Back in #payments."
          body="The link in the thread now shows Done. Lena confirms the second try worked."
          description="Lena tests the change. The second try works and there is only one charge."
        >
          <Thread done />
        </Moment>
      </div>
    </section>
  );
}

function Factory() {
  return (
    <section id="factory" aria-labelledby="factory-title">
      <div className="site-width">
        <div className="home-intro">
          <h2 className="site-display" id="factory-title">
            Inside the Factory.
          </h2>
          <p>{factoryLead}</p>
        </div>
        <div
          className="workspace product-view"
          role="img"
          aria-label="Forge reuses one payment ID. Reviewer checks for double charges and Tester tests the third try."
        >
          <Workspace />
        </div>
        <dl className="compatibility">
          <div>
            <dt>Agents</dt>
            <dd>
              {new Intl.ListFormat("en", { style: "long" }).format(codingTools)}
              .
            </dd>
          </div>
          <div>
            <dt>Code hosts</dt>
            <dd>GitHub, GitLab and Bitbucket Cloud.</dd>
          </div>
          <div>
            <dt>Merging</dt>
            <dd>
              Only people merge unless an administrator enables Autopilot and
              all required checks pass.
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

function Snippet({
  name,
  text,
  label,
}: {
  name: string;
  text: string;
  label: string;
}) {
  const id = `${name}-prompt`;
  return (
    <div className="snippet">
      <code id={id}>
        {text.split(/(?<=\w\/)/).map((part, index) => (
          <Fragment key={index}>
            {index > 0 && <wbr />}
            {part}
          </Fragment>
        ))}
      </code>
      <CopyButton source={id} size="md" variant="secondary">
        <span className="sr-only">Copy {label}</span>
      </CopyButton>
    </div>
  );
}

function Setup() {
  return (
    <section id="set-up" aria-labelledby="setup-title">
      <div className="site-width">
        <div className="home-intro">
          <h2 className="site-display" id="setup-title">
            Yours to run.
          </h2>
          <p>
            Free and open source (MIT). Run it on your server. There’s no hosted
            version.
          </p>
          <Dots art={server} phone={serverPhone} />
        </div>
        <div className="samples">
          <h3>Try it with Docker</h3>
          <Snippet name="laptop" text={tryCommand} label="trial command" />
          <p>
            Needs a language model.{" "}
            <TrackedLink
              href={tryUrl}
              tracking={{
                cta: "get_started",
                placement: "set_up",
                page: "home",
              }}
            >
              What it does
            </TrackedLink>
          </p>
          <h3>Or ask your agent</h3>
          <Snippet name="agent" text={agentPrompt} label="agent prompt" />
          <details>
            <summary>{installLabel}</summary>
            <Snippet
              name="server"
              text={installCommand}
              label="installation commands"
            />
            <p>
              Linux with Docker and a host name.{" "}
              <TrackedLink
                href={installUrl}
                tracking={{
                  cta: "install_server",
                  placement: "set_up",
                  page: "home",
                }}
              >
                Installation guide
              </TrackedLink>
            </p>
          </details>
        </div>
        <dl id="faq" aria-label="Questions">
          {faqs.map(({ question, answer }) => (
            <div key={question}>
              <dt>{question}</dt>
              <dd>{answer}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
