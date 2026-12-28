import { Pause, Play } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import "./landing.css";
import { Scene } from "@lictory/ui/scenes/scene";
import {
  agentPrompt,
  codingTools,
  faqs,
  heroLead,
  heroTitle,
  parts,
  steps,
} from "@lictory/marketing/components/landing/content";
import {
  BuildMock,
  MergeMock,
  PlanMock,
  SetupMock,
} from "@lictory/marketing/components/landing/mocks";
import { StructuredData } from "@lictory/marketing/components/landing/structured-data";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { CopyButton } from "@lictory/marketing/components/marketing/copy-button";
import {
  GetStartedCta,
  RepositoryCta,
} from "@lictory/marketing/components/marketing/get-started-cta";
import { MarketingHeader } from "@lictory/marketing/components/marketing/header";
import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import {
  installCommand,
  installLabel,
  installUrl,
  tryCommand,
  tryLabel,
  tryUrl,
} from "@lictory/marketing/lib/get-started";
import { openSource } from "@lictory/marketing/lib/open-source";

export function Landing() {
  return (
    <>
      <MarketingHeader page="home" overlay />
      <main id="main-content" className="home">
        <Hero />
        <Step id="plan" className="home-plan" {...steps.plan}>
          <Scene name="team" field="light" />
          <PlanMock />
        </Step>
        <Step id="build" className="home-build" {...steps.build}>
          <Scene name="trio" field="dark" />
          <BuildMock />
        </Step>
        <Step id="merge" className="home-merge" {...steps.merge}>
          <Scene name="person" field="light" />
          <MergeMock />
        </Step>
        <Parts />
        <YourSide />
        <Setup />
        <Answers />
        <End />
      </main>
      <MarketingFooter field="orange" />
      <StructuredData />
    </>
  );
}

/** The three places in the picture where something is decided or made. */
const pins = [
  { by: "person", text: "Your team approves the plan" },
  { by: "agent", text: "Agents build it" },
  { by: "person", text: "You merge" },
] as const;

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="hero" data-scene-motion="">
      <div className="site-width hero-words">
        <h1 id="hero-title" className="site-display">
          {heroTitle}
        </h1>
        <div>
          <p className="home-lead">{heroLead}</p>
          <div className="site-actions">
            <GetStartedCta placement="hero" page="home" label={tryLabel} />
            <CopyButton source="agent-prompt" variant="secondary">
              Copy prompt for your agent
            </CopyButton>
          </div>
          <p className="hero-note">{openSource.eyebrow}</p>
        </div>
      </div>
      <div className="hero-line">
        <Scene name="line" title field="orange" />
        <Scene name="line-tall" title field="orange" />
        <ol>
          {pins.map(({ by, text }, index) => (
            <li key={text} data-by={by}>
              <span>{index + 1}</span>
              {text}
            </li>
          ))}
        </ol>
      </div>
      <button
        type="button"
        className="hero-pause"
        data-motion-toggle=""
        aria-label="Pause the animation"
      >
        <Pause aria-hidden />
        <Play aria-hidden />
      </button>
    </section>
  );
}

function Heading({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="home-heading">
      <h2 id={`${id}-title`} className="site-display">
        {title}
      </h2>
      <p className="home-lead">{children}</p>
    </div>
  );
}

function Step({
  id,
  title,
  body,
  className,
  children,
}: {
  id: string;
  title: string;
  body: string;
  className: string;
  children: ReactNode;
}) {
  const heading = (
    <Heading id={id} title={title}>
      {body}
    </Heading>
  );
  const dark = id === "build";
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="home-section site-width"
    >
      {dark ? null : heading}
      <div className={`home-field ${className}`}>
        {dark ? heading : null}
        {children}
      </div>
      {dark ? (
        <ul aria-label="Works with" className="home-tools">
          {codingTools.map((tool) => (
            <li key={tool}>{tool}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Parts() {
  return (
    <section
      id="parts"
      aria-labelledby="parts-title"
      className="home-section site-width"
    >
      <Heading id="parts" title="Start with one part. Add the other later.">
        Team chat, with agents in it, comes with both.
      </Heading>
      <div className="home-parts">
        {parts.map((part) => (
          <section key={part.name} aria-label={part.name}>
            <h3>{part.name}</h3>
            <ul>
              {part.items.map((item) => (
                <li key={item.name}>
                  <div className="home-field">
                    <Scene name={item.scene} field="light" />
                  </div>
                  <h4>{item.name}</h4>
                  <p>{item.body}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}

function YourSide() {
  return (
    <section
      id="self-hosted"
      aria-labelledby="self-hosted-title"
      className="home-section site-width"
    >
      <div className="home-field home-side">
        <div>
          <h2 id="self-hosted-title" className="site-display">
            It runs on your side.
          </h2>
          <p className="home-lead">
            There is no Lictory cloud. You choose the server, the code host and
            the model.
          </p>
        </div>
        <div className="home-map">
          <Scene name="host" title field="light" />
          <p data-at="server">Your server</p>
          <p data-at="machines">Your machines</p>
          <p data-at="code">Your code host</p>
          <p data-at="model">Your model</p>
        </div>
      </div>
    </section>
  );
}

/** Ways to begin. Radio buttons, so the choice needs no script. */
const starts = [
  {
    id: "agent",
    label: "Ask your agent",
    text: agentPrompt,
    copy: "Copy prompt",
    note: "The page tells it what to read and what to ask you.",
  },
  {
    id: "laptop",
    label: "Laptop",
    text: tryCommand,
    copy: "Copy command",
    note: "Needs Docker and a language model.",
    link: { href: tryUrl, label: "What it does", cta: "get_started" },
  },
  {
    id: "server",
    label: "Server",
    text: installCommand,
    copy: "Copy commands",
    note: "Linux with Docker, and a host name.",
    link: { href: installUrl, label: installLabel, cta: "install_server" },
  },
] as const;

function Setup() {
  return (
    <section
      id="set-up"
      aria-labelledby="set-up-title"
      className="home-section site-width home-setup"
    >
      <div>
        <h2 id="set-up-title" className="site-display">
          Let your agent set it up.
        </h2>
        <p className="home-lead">
          Our docs and commands are written for coding agents too. Or run the
          command yourself.
        </p>
        <fieldset className="home-start">
          <legend className="sr-only">Where to start</legend>
          <div className="home-start-choices">
            {starts.map(({ id, label }, index) => (
              <label key={id}>
                <input
                  type="radio"
                  name="start"
                  value={id}
                  defaultChecked={index === 0}
                />
                {label}
              </label>
            ))}
          </div>
          {starts.map((start) => (
            <div key={start.id} data-start={start.id}>
              <code id={`${start.id}-prompt`}>
                {/* A long address breaks after a slash, not inside a word. */}
                {start.text.split(/(?<=\w\/)/).map((part, index) => (
                  <Fragment key={index}>
                    {index > 0 && <wbr />}
                    {part}
                  </Fragment>
                ))}
              </code>
              <div>
                <CopyButton source={`${start.id}-prompt`} size="md">
                  {start.copy}
                </CopyButton>
                <p>
                  {start.note}{" "}
                  {"link" in start ? (
                    <TrackedLink
                      href={start.link.href}
                      tracking={{
                        cta: start.link.cta,
                        placement: "set_up",
                        page: "home",
                      }}
                    >
                      {start.link.label}
                    </TrackedLink>
                  ) : null}
                </p>
              </div>
            </div>
          ))}
        </fieldset>
      </div>
      <SetupMock />
    </section>
  );
}

function Answers() {
  return (
    <section
      id="faq"
      aria-label="Questions"
      className="home-section site-width home-answers"
    >
      {faqs.map(({ question, answer }) => (
        <div key={question}>
          <h3>{question}</h3>
          <p>{answer}</p>
        </div>
      ))}
    </section>
  );
}

function End() {
  return (
    <section aria-labelledby="end-title" className="home-end">
      <div className="site-width">
        <div>
          <h2 id="end-title" className="site-display">
            Start with one task.
          </h2>
          <div className="site-actions">
            <GetStartedCta placement="final" page="home" label={tryLabel} />
            <RepositoryCta
              placement="final"
              page="home"
              label="View on GitHub"
            />
          </div>
        </div>
        <Scene name="task" field="orange" />
      </div>
    </section>
  );
}
