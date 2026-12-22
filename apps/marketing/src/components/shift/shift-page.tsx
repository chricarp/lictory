import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarClock,
  Check,
  CircleX,
  GitMerge,
  Hand,
  SquarePen,
  UserCheck,
  Zap,
} from "lucide-react";

import {
  shiftAudience,
  shiftControls,
  shiftDay,
  shiftFacts,
  shiftFaqs,
  shiftHero,
  shiftWays,
} from "@lictory/marketing/components/shift/content";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { CtaLink } from "@lictory/marketing/components/marketing/cta-link";
import { MarketingHeader } from "@lictory/marketing/components/marketing/header";
import type { CtaTracking } from "@lictory/marketing/lib/cta-analytics";
import {
  shiftDocsUrl,
  shiftInstallUrl,
} from "@lictory/marketing/lib/get-started";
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
        <Day />
        <Control />
        <Machines />
        <Ways />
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
  phone?: readonly [number, number];
}) {
  return (["light", "dark"] as const).map((theme) => (
    <picture key={theme} data-theme={theme} className="shift-shot">
      {phone ? (
        <source
          media="(max-width: 767px)"
          srcSet={`/shift/${name}-phone-${theme}.webp`}
          width={phone[0]}
          height={phone[1]}
        />
      ) : null}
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

function Heading({
  id,
  label,
  title,
  compact = false,
  children,
}: {
  id: string;
  label: string;
  title: string;
  compact?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={compact ? "section-heading compact" : "section-heading"}>
      <p className="marker">{label}</p>
      <h2 id={`${id}-title`}>{title}</h2>
      {children ? <p className="section-intro">{children}</p> : null}
    </div>
  );
}

function Actions({ placement }: { placement: CtaTracking["placement"] }) {
  return (
    <>
      <CtaLink
        href={shiftInstallUrl}
        tracking={{ cta: "shift_install", placement, page: "shift" }}
        size="lg"
      >
        Install it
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

const StatusLine = () => (
  <p className="cta-next-step">
    New, no release yet.{" "}
    <a href="#status" className="section-intro-link">
      What is not proven
    </a>
  </p>
);

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="hero site-width">
      <div className="hero-copy">
        <div>
          <p className="marker">{shift.name}</p>
          <h1 id="hero-title">{shiftHero.title}</h1>
        </div>
        <div className="hero-side">
          <p className="hero-lead">{shiftHero.lead}</p>
          <div className="hero-actions">
            <Actions placement="hero" />
          </div>
          <StatusLine />
        </div>
      </div>
      <Tray caption="Work, the first page: what needs you, then what runs.">
        <Shot
          name="work"
          phone={[780, 1520]}
          size={[2320, 1467]}
          alt="The Work page. Under Needs you: an agent asks how long access logs should stay, another asks to run a database migration, one change is ready to merge and one has failed checks. Under Running: five jobs."
        />
      </Tray>
      <dl className="shift-audience">
        {shiftAudience.map(({ title, body }) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const dayIcons = [CalendarClock, SquarePen, Hand, CircleX, GitMerge] as const;

function Day() {
  return (
    <section
      id="day"
      aria-labelledby="day-title"
      className="section site-width"
    >
      <Heading
        id="day"
        label="A day with it"
        title="You start it, answer it and merge it"
      >
        The agent does what is in between, and you can read along, steer it or
        open its workspace.
      </Heading>
      <ol className="loop" aria-label="A day with Shift">
        {shiftDay.map(({ time, title, body, by, note }, index) => {
          const Icon = dayIcons[index]!;
          const By = by === "person" ? UserCheck : Zap;
          return (
            <li key={time} className="loop-stage">
              <div className="loop-head">
                <span className="loop-icon">
                  <Icon aria-hidden />
                </span>
                <span className="loop-index">{time}</span>
              </div>
              <h3>{title}</h3>
              <p>{body}</p>
              <p className="loop-gate">
                <By aria-hidden />
                <span>
                  <span className="sr-only">
                    {by === "person" ? "By a person: " : "By a rule: "}
                  </span>
                  {note}
                </span>
              </p>
            </li>
          );
        })}
      </ol>
      <Tray caption="A finished job: the conversation, the change and its gates, what it cost.">
        <Shot
          name="job"
          phone={[780, 1520]}
          size={[2320, 1467]}
          alt="The job Allow partial refunds: the agent’s plan and work on the left, and on the right a pull request that is ready to merge with checks passed and an approval, its cost and its one attempt on builder-1."
        />
      </Tray>
    </section>
  );
}

function Control() {
  return (
    <section
      id="control"
      aria-labelledby="control-title"
      className="agents ink"
    >
      <div className="site-width">
        <Heading
          id="control"
          label="Control"
          title="An agent can say it is done. The gates decide."
        >
          What it reads, an issue or a web page, permits nothing. A person does,
          or a rule a person set.
        </Heading>
        <div className="shift-evidence">
          <figure className="shift-figure">
            <div className="shift-panel">
              <Shot
                name="blocked"
                size={[606, 660]}
                alt="A change that cannot merge yet: the test check failed, mateo-l requested changes and it needs a person’s approval. The Merge button is off."
              />
            </div>
            <figcaption>A change says what it still needs.</figcaption>
          </figure>
          <figure className="shift-figure">
            <div className="shift-panel">
              <Shot
                name="budgets"
                phone={[718, 714]}
                size={[1728, 516]}
                alt="Three budgets: the organization’s daily tokens and the monthly dollars of Payments and Infrastructure, each with its use and when it resets."
              />
            </div>
            <figcaption>
              Budgets. A model without a known price cannot start under one in
              dollars.
            </figcaption>
          </figure>
        </div>
        <dl className="trust-list">
          {shiftControls.map(({ title, body }) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{body}</dd>
            </div>
          ))}
        </dl>
        <p className="shift-more">
          <a href={`${shiftDocsUrl}/security`} className="section-intro-link">
            What the sandbox holds, and what it does not
          </a>
        </p>
      </div>
    </section>
  );
}

function Machines() {
  return (
    <section
      id="machines"
      aria-labelledby="machines-title"
      className="section site-width"
    >
      <Heading
        id="machines"
        label="Your machines"
        title="One server to begin with, a fleet when you need it"
      >
        One command starts the hub. Another adds a machine.
      </Heading>
      <Tray caption="The fleet: a default pool, and one that only a single project may use.">
        <Shot
          name="fleet"
          phone={[718, 1334]}
          size={[2146, 730]}
          alt="Two pools of nodes. Default has builder-1 with 2 of 8 slots in use and builder-2 with 2 of 4. Production access, for one project only, has vault-1, which is draining, and vault-2."
        />
      </Tray>
      <dl className="hosting-facts">
        {shiftFacts.map(({ title, body }) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>{body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Ways() {
  return (
    <section
      id="with-lictory"
      aria-labelledby="with-lictory-title"
      className="section shift-ways-section site-width"
    >
      <Heading
        id="with-lictory"
        label="With Lictory"
        title="Alone, or as Lictory’s fleet"
      >
        Two products. Each works without the other.
      </Heading>
      <ul className="shift-ways">
        {shiftWays.map(({ name, when, points }) => (
          <li key={name} className="shift-way">
            <h3>{name}</h3>
            <p>{when}</p>
            <ul>
              {points.map((point) => (
                <li key={point}>
                  <Check aria-hidden />
                  {point}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="shift-more">
        <Link href="/" className="section-intro-link">
          What Lictory is
        </Link>
        <a href={`${shiftDocsUrl}/lictory`} className="section-intro-link">
          How the two connect
        </a>
      </p>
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
      <Heading id="faq" compact label="Questions" title="Before you install" />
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
        <p>One Linux server with Docker is enough to try it.</p>
        <p className="shift-notice">{shiftForkNotice}</p>
      </div>
      <div>
        <div className="final-cta-actions">
          <Actions placement="final" />
        </div>
        <StatusLine />
      </div>
    </section>
  );
}
