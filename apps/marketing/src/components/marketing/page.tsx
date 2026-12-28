import Link from "next/link";
import { ArrowRight, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";

import { formatDate } from "@lictory/marketing/components/marketing/comparison-parts";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import { MarketingHeader } from "@lictory/marketing/components/marketing/header";
import {
  GetStartedCta,
  InstallServerLink,
  RepositoryCta,
} from "@lictory/marketing/components/marketing/get-started-cta";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";

/** Shared marketing frame for public guides and comparisons. */
export function MarketingPage({
  page,
  children,
}: {
  /** Reported with the page's calls to action. */
  page: CtaPageType;
  children: ReactNode;
}) {
  return (
    <>
      <MarketingHeader page={page} />
      <main id="main-content" className="site-width marketing-article">
        <div>{children}</div>
      </main>
      <MarketingFooter />
    </>
  );
}

/** Visible trail matching the page's BreadcrumbList structured data. */
export function Breadcrumbs({
  items,
}: {
  items: ReadonlyArray<{ name: string; href?: string }>;
}) {
  return (
    <nav aria-label="Breadcrumb" className="site-trail">
      <ol>
        {items.map((item, index) => (
          <li key={item.name}>
            {index > 0 ? <ChevronRight aria-hidden /> : null}
            {item.href ? (
              <Link href={item.href}>{item.name}</Link>
            ) : (
              <span aria-current="page">{item.name}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function PageHeading({
  title,
  lead,
  children,
}: {
  title: string;
  lead: string;
  children?: ReactNode;
}) {
  return (
    <header className="article-heading">
      <h1>{title}</h1>
      <p>{lead}</p>
      {children}
    </header>
  );
}

export function Updated({
  date,
  reviewed,
}: {
  date: string;
  /** When facts about other products were last checked against their sites. */
  reviewed?: string;
}) {
  return (
    <p className="article-date">
      Updated <time dateTime={date}>{formatDate(date)}</time>
      {reviewed ? (
        <>
          {" · "}Last reviewed{" "}
          <time dateTime={reviewed}>{formatDate(reviewed)}</time>
        </>
      ) : null}
    </p>
  );
}

export function headingId(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return `${node}`;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

const markdownComponents: Components = {
  h2: ({ children }) => <h2 id={headingId(textOf(children))}>{children}</h2>,
  a: ({ href = "", children }) =>
    href.startsWith("/") ? (
      <Link href={href}>{children}</Link>
    ) : (
      <a href={href} rel="noopener">
        {children}
      </a>
    ),
};

/** Long-form copy, styled as .prose in app/styles.css. */
export function Prose({ children }: { children: string }) {
  return (
    <div className="prose">
      <ReactMarkdown components={markdownComponents}>{children}</ReactMarkdown>
    </div>
  );
}

export function TryLictory({
  page,
  title = "Try Lictory on your computer",
  children = "Give an agent a task on the sample project, or write your first specification.",
}: {
  page: CtaPageType;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <aside className="article-next" data-field="orange">
      <h2>{title}</h2>
      <p>{children}</p>
      <div className="site-actions">
        <GetStartedCta placement="final" page={page} />
        <RepositoryCta placement="final" page={page} />
      </div>
      <InstallServerLink placement="final" page={page} />
    </aside>
  );
}

export function LinkCard({
  href,
  title,
  children,
}: {
  href: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className="link-card">
      <span>
        {title}
        <ArrowRight aria-hidden />
      </span>
      <span>{children}</span>
    </Link>
  );
}
