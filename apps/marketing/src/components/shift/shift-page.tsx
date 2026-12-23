import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";

import {
  shiftFaqs,
  shiftHero,
  shiftKeysSession,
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
          <h1 id="hero-title">
            {/* One line per sentence, never a break inside the first. */}
            {shiftHero.title.split(/(?<=\.) /).map((sentence, index) => (
              <span key={sentence} className="block">
                {index ? " " : null}
                {sentence}
              </span>
            ))}
          </h1>
        </div>
        <div className="hero-side">
          <p className="hero-lead">{shiftHero.lead}</p>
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
      <Tray caption="A finished job: what speaks for its change, what is open, and the exact commit.">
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

function Proof({
  of: { title, body },
  note,
  children,
}: {
  of: { title: string; body: string };
  note?: string;
  children: ReactNode;
}) {
  return (
    <li className="shift-proof">
      <div>
        <h3>{title}</h3>
        <p>{body}</p>
        {note ? <p className="shift-proof-note">{note}</p> : null}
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
          <p className="marker">Proof</p>
          <h2 id="proof-title">Try to break it</h2>
          <p className="section-intro">Three tests you can run yourself.</p>
        </div>
        <ol>
          <Proof
            of={shiftProofs.machine}
            note="From a test run with a scripted model."
          >
            <Shot
              name="recovered"
              size={[1525, 820]}
              phone={[780, 905]}
              alt="The activity of a job: started on builder-1, builder-1 stopped responding, recovered on builder-2 as attempt 2, then the agent goes on and finishes."
            />
          </Proof>
          <Proof of={shiftProofs.commit}>
            <Shot
              name="moved"
              size={[1564, 334]}
              phone={[780, 648]}
              alt="The same change after another push. For it: 3 checks passed. Open: needs a person’s approval, no recorded test after the last edit. The only button is Approve."
            />
          </Proof>
          <Proof
            of={shiftProofs.keys}
            note="With API keys. A subscription differs, see below."
          >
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
      <Tray caption="Work, the first page: a day on three machines, and what waits for a person.">
        <Shot
          name="work"
          size={[2320, 1468]}
          phone={[780, 1520]}
          alt="The Work page: the last 24 hours of three machines as a timeline, then Needs you with 7 rows. An agent asks how long access logs should stay, another asks to run a migration with Allow once and Deny, three changes are ready to review and one has failed checks."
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
          <h3>Not yet proven</h3>
          <ul>
            {shiftStatus.unproven.map((item) => (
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
        <h2 id="start-title">Give it one small job</h2>
        <p>Something a test can prove.</p>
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
