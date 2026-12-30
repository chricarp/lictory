import Link from "next/link";
import { ArrowRight, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";

import "./pages.css";
import mark from "@lictory/ui/dots/mark.webp";
import markPhone from "@lictory/ui/dots/mark-phone.webp";
import palm from "@lictory/ui/dots/palm-white.webp";
import palmPhone from "@lictory/ui/dots/palm-white-phone.webp";
import point from "@lictory/ui/dots/point-white.webp";
import pointPhone from "@lictory/ui/dots/point-white-phone.webp";
import { Dots } from "@lictory/ui/dots/dots";
import { MarketingFooter } from "@lictory/marketing/components/marketing/chrome";
import {
  CobaltHeader,
  MarketingHeader,
} from "@lictory/marketing/components/marketing/header";
import {
  GetStartedCta,
  InstallServerLink,
  RepositoryCta,
} from "@lictory/marketing/components/marketing/get-started-cta";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";

/** The frame of every page below the home page. */
export function MarketingPage({
  page,
  hero,
  field,
  closing,
  children,
}: {
  /** Reported with the page's calls to action. */
  page: CtaPageType;
  /** The first screen, as wide as the window. */
  hero?: ReactNode;
  /** A cobalt first screen. */
  field?: "blue";
  /** The heading of the field that ends the page; without it there is none. */
  closing?: string;
  children?: ReactNode;
}) {
  return (
    <>
      <MarketingHeader page={page} />
      <main id="main-content" className="site-main">
        {hero ? (
          <div data-field={field}>
            {hero}
            {field && <CobaltHeader page={page} />}
          </div>
        ) : null}
        <div className="site-width page">{children}</div>
        {closing ? <TryLictory page={page} title={closing} /> : null}
      </main>
      <MarketingFooter cobaltPage={closing ? page : undefined} />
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
    <nav aria-label="Breadcrumb" className="page-trail">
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

/** The page's name, what it is in a sentence or two, and its picture. */
export function PageHeading({
  title,
  lead,
  picture,
  children,
}: {
  title: string;
  lead: string;
  picture?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="page-head" data-picture={picture ? "" : undefined}>
      <div>
        <h1 className="site-display">{title}</h1>
        <p className="page-lead">{lead}</p>
        {children}
      </div>
      {picture}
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
    <p className="page-date">
      <span>
        Updated <time dateTime={date}>{formatDate(date)}</time>
      </span>
      {reviewed ? (
        <span>
          Facts checked <time dateTime={reviewed}>{formatDate(reviewed)}</time>
        </span>
      ) : null}
    </p>
  );
}

export function formatDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** A section with a display heading. */
export function PageSection({
  id,
  title,
  className,
  children,
}: {
  id: string;
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={className ? `page-section ${className}` : "page-section"}
    >
      <h2 id={`${id}-title`} className="site-display">
        {title}
      </h2>
      {children}
    </section>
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

const checkbox = "[ ] ";

const markdownComponents: Components = {
  h2: ({ children }) => (
    <h2 id={headingId(textOf(children))} className="site-display">
      {children}
    </h2>
  ),
  a: ({ href = "", children }) =>
    href.startsWith("/") ? (
      <Link href={href}>{children}</Link>
    ) : (
      <a href={href} rel="noopener">
        {children}
      </a>
    ),
  // A checklist (`- [ ] …`) keeps its Markdown form in the page's .md twin.
  li: ({ children }) => {
    const [first, ...rest] = Array.isArray(children)
      ? (children as ReactNode[])
      : [children];
    return typeof first === "string" && first.startsWith(checkbox) ? (
      <li className="check">
        {first.slice(checkbox.length)}
        {rest}
      </li>
    ) : (
      <li>{children}</li>
    );
  },
};

const inlineComponents: Components = {
  ...markdownComponents,
  p: ({ children }) => children,
};

/** Markdown inside a line of text. */
export function Inline({ children }: { children: string }) {
  return (
    <ReactMarkdown components={inlineComponents}>{children}</ReactMarkdown>
  );
}

/** What a cell says before its value on a phone: "Price:", "Ready?". */
function cellLabel(column: string) {
  return column.endsWith("?") ? column : `${column}:`;
}

/**
 * A table of a few words per cell. On a phone each row becomes a block that
 * names its cells, so nothing scrolls sideways.
 */
export function Table({
  caption,
  columns,
  rows,
}: {
  caption?: string;
  columns: readonly string[];
  rows: ReadonlyArray<readonly ReactNode[]>;
}) {
  return (
    <table className="site-table" data-columns={columns.length}>
      {caption ? <caption className="sr-only">{caption}</caption> : null}
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, ...cells], row) => (
          <tr key={row}>
            <th scope="row">{name}</th>
            {cells.map((cell, index) => (
              <td key={index} data-label={cellLabel(columns[index + 1]!)}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MarkdownTable({ children }: { children: string }) {
  const [columns, , ...rows] = children
    .trim()
    .split("\n")
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  return (
    <Table
      columns={columns!}
      rows={rows.map((row) =>
        row.map((cell, index) => <Inline key={index}>{cell}</Inline>),
      )}
    />
  );
}

/** The level-2 headings of a Markdown document, as links to them. */
export function markdownContents(markdown: string) {
  return [...markdown.matchAll(/^## (.+)$/gm)].map(([, title]) => ({
    id: headingId(title!),
    title: title!,
  }));
}

/**
 * Long-form copy: CommonMark, plus tables, which its renderer does not have.
 * Cells hold a few words and never a "|".
 */
export function Prose({ children }: { children: string }) {
  return (
    <div className="prose">
      {children.split(/((?:^\|.*\|(?:\n|$))+)/m).map((part, index) =>
        part.startsWith("|") ? (
          <MarkdownTable key={index}>{part}</MarkdownTable>
        ) : (
          <ReactMarkdown key={index} components={markdownComponents}>
            {part}
          </ReactMarkdown>
        ),
      )}
    </div>
  );
}

/** Up to three questions, side by side. */
export function Answers({
  faqs,
}: {
  faqs: ReadonlyArray<{ question: string; answer: string }>;
}) {
  return (
    <section id="faq" aria-label="Questions" className="page-section page-row">
      {faqs.map(({ question, answer }) => (
        <div key={question}>
          <h2>{question}</h2>
          <p>{answer}</p>
        </div>
      ))}
    </section>
  );
}

/**
 * What to do after reading: a cobalt field that runs into the footer. On the
 * pages about other tools a hand reaches for the button; elsewhere it holds
 * the mark.
 */
function TryLictory({ page, title }: { page: CtaPageType; title: string }) {
  const reaches = page === "comparison" || page === "alternatives";
  return (
    <aside className="page-next" data-field="blue">
      <div className="site-width">
        <div className="page-next-hand">
          {reaches ? (
            <Dots art={point} phone={pointPhone} className="point" />
          ) : (
            <>
              <Dots art={palm} phone={palmPhone} />
              <Dots art={mark} phone={markPhone} className="mark" />
            </>
          )}
        </div>
        <div>
          <h2 className="site-display">{title}</h2>
          <div className="site-actions">
            <GetStartedCta placement="final" page={page} />
            <RepositoryCta placement="final" page={page} />
          </div>
          <InstallServerLink placement="final" page={page} />
        </div>
      </div>
      <CobaltHeader page={page} />
    </aside>
  );
}

/** Long text with its contents beside it, which stay in view on a wide screen. */
export function Article({
  label,
  contents,
  children,
}: {
  /** The accessible name of the contents. */
  label: string;
  contents: ReadonlyArray<{ id: string; title: string }>;
  children: ReactNode;
}) {
  return (
    <div className="page-article">
      <nav aria-label={label}>
        <p>On this page</p>
        <ol>
          {contents.map(({ id, title }) => (
            <li key={id}>
              <a href={`#${id}`}>{title}</a>
            </li>
          ))}
        </ol>
      </nav>
      <article>{children}</article>
    </div>
  );
}

/** Links to other pages, one line each. */
export function LinkList({
  links,
  large = false,
}: {
  /** The page's main content, not a footnote to it. */
  large?: boolean;
  links: ReadonlyArray<{ href: string; title: string; description?: string }>;
}) {
  return (
    <ul className="page-links" data-large={large || undefined}>
      {links.map(({ href, title, description }) => (
        <li key={href}>
          <Link href={href}>
            <span>{title}</span>
            {description ? <span>{description}</span> : null}
            <ArrowRight aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
