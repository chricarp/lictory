import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";

import {
  shiftFaqs,
  shiftFleet,
  shiftHero,
  shiftKeysSession,
  shiftNight,
  shiftProofs,
  shiftReasons,
  shiftWork,
} from "@lictory/marketing/components/shift/content";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { CtaLink } from "@lictory/marketing/components/marketing/cta-link";
import { MarketingHeader } from "@lictory/marketing/components/marketing/header";
import type { CtaTracking } from "@lictory/marketing/lib/cta-analytics";
import { shiftDocsUrl } from "@lictory/marketing/lib/get-started";
import { shift, shiftForkNotice, shiftStatus } from "@lictory/ui/shift";

// /shift: server-rendered without client components, so the published page
// needs no React (scripts/static-pages.ts). The pictures are the real console
// with its synthetic demo organization.

export function ShiftPage() {
  return (
    <div className="marketing-site shift-page min-h-dvh bg-background text-foreground">
      <MarketingHeader sections="/" page="shift" />
      <main id="main-content">
        <Hero />
        <Night />
        <Fleet />
        <Proofs />
        <Work />
        <Status />
        <Faq />
        <FinalCta />
      </main>
      <MarketingFooter sections="/" />
    </div>
  );
}

/**
 * A screenshot in the page's theme, with a phone's own on phones. Both themes
 * load lazily and one is not displayed, so only the visible file downloads.
 */
function Shot({
  name,
  alt,
  size: [width, height],
  phone,
}: {
  name: string;
  alt: string;
  size: readonly [number, number];
  /** The size of the phone's own file. */
  phone: readonly [number, number];
}) {
  return (["light", "dark"] as const).map((theme) => (
    <picture key={theme} data-theme={theme} className="shift-shot">
      <source
        media="(max-width: 767px)"
        srcSet={`/shift/${name}-phone-${theme}.webp`}
        width={phone[0]}
        height={phone[1]}
      />
      <img
        src={`/shift/${name}-${theme}.webp`}
        alt={alt}
        width={width}
        height={height}
        loading="lazy"
        decoding="async"
      />
    </picture>
  ));
}

function Tray({ children, caption }: { children: ReactNode; caption: string }) {
  return (
    <figure className="shift-figure">
      <div className="scene-stage">{children}</div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

function Actions({ placement }: { placement: CtaTracking["placement"] }) {
  return (
    <>
      <CtaLink
        href={shiftDocsUrl}
        tracking={{ cta: "shift_docs", placement, page: "shift" }}
        size="lg"
      >
        Read the docs
        <ArrowRight aria-hidden className="size-4" />
      </CtaLink>
      <CtaLink
        href={shift.repositoryUrl}
        tracking={{ cta: "shift_github", placement, page: "shift" }}
        size="lg"
        variant="secondary"
      >
        Source code
      </CtaLink>
    </>
  );
}

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="hero site-width">
      <div className="hero-copy">
        <div>
          <p className="marker">{shift.name}</p>
          <h1 id="hero-title">{shiftHero.title}</h1>
          <p className="shift-promise">{shiftHero.promise}</p>
        </div>
        <div className="hero-side">
          <p className="hero-lead">{shiftHero.lead}</p>
          <p className="shift-why">{shiftHero.whyNow}</p>
          <div className="hero-actions">
            <Actions placement="hero" />
          </div>
          <p className="cta-next-step">
            {shift.license} licensed. New, no release yet:{" "}
            <a href="#status" className="section-intro-link">
              where it stands
            </a>
          </p>
        </div>
      </div>
      <Tray caption="Sample data. A finished job: what speaks for its change, what is open, and the exact commit.">
        <Shot
          name="review"
          size={[2320, 1468]}
          phone={[780, 1520]}
          alt="The job Allow partial refunds, ready to merge. For it: 3 checks passed, the agent ran pnpm test, Jonas Weber and priya-r approved. Open: nothing. Below: the commit, with Approve and Merge, the request, what the agent says and the changed files."
        />
      </Tray>
      <dl className="shift-facts">
        {shiftReasons.map(({ title, body }) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Night() {
  return (
    <section
      id="main"
      aria-labelledby="main-title"
      className="section site-width"
    >
      <div className="section-heading">
        <p className="marker">Overnight</p>
        <h2 id="main-title">{shiftNight.title}</h2>
        <p className="section-intro">
          {shiftNight.lead}{" "}
          <a href={`${shiftDocsUrl}/automation`} className="section-intro-link">
            How it works
          </a>
        </p>
      </div>
      <div className="shift-proof shift-night">
        <dl className="shift-facts">
          {shiftNight.steps.map(({ title, body }) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{body}</dd>
            </div>
          ))}
        </dl>
        <figure>
          <div className="shift-panel">
            <Shot
              name="main"
              size={[1456, 644]}
              phone={[716, 726]}
              alt="The default branch in a project’s automation. When main breaks, have a fix ready, and First run what failed once more are both on. Below, three workflows: Lint passed, Test failed and has the job PAY-22, Browser tests are flaky, with the test’s name."
            />
          </div>
          <figcaption>
            Sample data. One failure went to an agent, as PAY-22. The other
            passed when it ran again.
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

function Fleet() {
  return (
    <section
      id="agents"
      aria-labelledby="agents-title"
      className="section site-width"
    >
      <div className="section-heading">
        <p className="marker">Coding agents</p>
        <h2 id="agents-title">{shiftFleet.title}</h2>
        <p className="section-intro">
          {shiftFleet.lead}{" "}
          <a
            href={`${shiftDocsUrl}/coding-agents`}
            className="section-intro-link"
          >
            How it works
          </a>
        </p>
      </div>
      <Tray caption="Sample data. Six machines: a new Claude Code tried on one, a Codex update that failed on another, and two plans that need a sign-in.">
        <Shot
          name="fleet"
          size={[2560, 1620]}
          phone={[780, 1520]}
          alt="Machines, Agents. At the top: Codex 0.181.0 failed on builder-3, with Try again, and on builder-2 the ChatGPT plan is signed out and the Claude plan ends in 3 days, each with Sign in. Below, the versions of Claude Code, Codex, GitHub Copilot, OpenCode and Pi on six machines."
        />
      </Tray>
      <dl className="shift-facts">
        {shiftFleet.facts.map(({ title, body }) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Proof({
  of: { title, body, note },
  children,
}: {
  of: { title: string; body: string; note: string };
  children: ReactNode;
}) {
  return (
    <li className="shift-proof">
      <div>
        <h3>{title}</h3>
        <p>{body}</p>
        <p className="shift-proof-note">{note}</p>
      </div>
      <div className="shift-panel">{children}</div>
    </li>
  );
}

function Proofs() {
  return (
    <section
      id="proof"
      aria-labelledby="proof-title"
      className="agents ink shift-proofs"
    >
      <div className="site-width">
        <div className="section-heading">
          <p className="marker">Tests</p>
          <h2 id="proof-title">Try to break it</h2>
          <p className="section-intro">
            Three tests, and what they look like. They need an installation, and
            there is no release yet.
          </p>
        </div>
        <ol>
          <Proof of={shiftProofs.machine}>
            <Shot
              name="recovered"
              size={[1480, 820]}
              phone={[780, 988]}
              alt="The activity of a job: started on builder-1, builder-1 stopped responding, recovered on builder-2 as attempt 2, then the agent goes on and finishes."
            />
          </Proof>
          <Proof of={shiftProofs.commit}>
            <Shot
              name="moved"
              size={[1564, 270]}
              phone={[780, 584]}
              alt="The same change after another push. For it: 3 checks passed. Open: needs a person’s approval. The only button is Approve."
            />
          </Proof>
          <Proof of={shiftProofs.keys}>
            <pre className="shift-session">
              <code>{shiftKeysSession}</code>
            </pre>
          </Proof>
        </ol>
        <p className="shift-more">
          <a href={`${shiftDocsUrl}/security`} className="section-intro-link">
            What holds, and what does not
          </a>
        </p>
      </div>
    </section>
  );
}

function Work() {
  return (
    <section
      id="work"
      aria-labelledby="work-title"
      className="section site-width"
    >
      <div className="section-heading">
        <p className="marker">A day with it</p>
        <h2 id="work-title">One list of what needs you</h2>
        <p className="section-intro">
          Answer a question, review a change. The rest goes on without you.
        </p>
      </div>
      <Tray caption="Sample data. Work in the morning: the night on three machines, and what waits for a person.">
        <Shot
          name="work"
          size={[2320, 1468]}
          phone={[780, 1520]}
          alt="The Work page in the morning: 19 merged, 33 finished, 3 failed since yesterday evening, then the last 24 hours of three machines as a timeline. Under Needs you, 6 rows: an agent asks how long access logs should stay, another wants to run a migration, with Allow once and Deny, one waits for a message, two changes wait for review and one has failed checks."
        />
      </Tray>
      <dl className="shift-facts">
        {shiftWork.map(({ title, body }) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Status() {
  return (
    <section
      id="status"
      aria-labelledby="status-title"
      className="section site-width"
    >
      <div className="shift-status">
        <div>
          <h2 id="status-title">Where it stands</h2>
          <p>{shiftStatus.summary}</p>
          <p>{shiftStatus.tested}</p>
        </div>
        <div>
          <h3>Not tried yet</h3>
          <ul>
            {shiftStatus.untried.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

function Faq() {
  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className="section site-width split"
    >
      <div className="section-heading compact">
        <h2 id="faq-title">Questions</h2>
      </div>
      <div className="faq-list">
        {shiftFaqs.map(({ question, answer }) => (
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
        <h2 id="start-title">Read it before you run it</h2>
        <p>
          There is no release yet. The docs say what holds and what does not.
        </p>
        <p className="shift-notice">{shiftForkNotice}</p>
      </div>
      <div>
        <div className="final-cta-actions">
          <Actions placement="final" />
        </div>
        <p className="cta-next-step">
          Planning in Lictory?{" "}
          <a href={`${shiftDocsUrl}/lictory`} className="section-intro-link">
            How the two connect
          </a>
        </p>
      </div>
    </section>
  );
}
