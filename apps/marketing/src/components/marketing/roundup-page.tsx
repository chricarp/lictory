import book from "@lictory/ui/dots/book.webp";
import bookPhone from "@lictory/ui/dots/book-phone.webp";
import { Dots } from "@lictory/ui/dots/dots";
import scale from "@lictory/ui/dots/scale.webp";
import scalePhone from "@lictory/ui/dots/scale-phone.webp";
import server from "@lictory/ui/dots/server.webp";
import serverPhone from "@lictory/ui/dots/server-phone.webp";
import Link from "next/link";
import type { ReactNode } from "react";

import { JsonLd } from "@lictory/marketing/components/json-ld";
import { Sources } from "@lictory/marketing/components/marketing/comparison-parts";
import {
  Answers,
  Breadcrumbs,
  headingId,
  Inline,
  LinkList,
  MarketingPage,
  PageHeading,
  PageSection,
  Prose,
  Table,
  Updated,
} from "@lictory/marketing/components/marketing/page";
import {
  compareIndexPath,
  comparisonPath,
  comparisons,
} from "@lictory/marketing/content/comparisons";
import { product } from "@lictory/marketing/content/products";
import {
  glanceColumns,
  glanceValue,
  roundupGroups,
  roundupMethod,
  roundupProducts,
  roundupReviewed,
  roundups,
  type Roundup,
  type RoundupEntry,
} from "@lictory/marketing/content/roundups";
import { roundupStructuredData } from "@lictory/marketing/lib/comparison-structured-data";

const pictures: Record<string, ReactNode> = {
  "/self-hosted-jira-alternative": (
    <Dots
      art={server}
      phone={serverPhone}
      first
      className="roundup-art arm-left"
    />
  ),
  "/best-requirements-management-tools": (
    <Dots
      art={book}
      phone={bookPhone}
      first
      className="roundup-art arm-right"
    />
  ),
};

// An alternatives or "best tools" page: one table to decide with, then a few
// sentences on each product.

export function RoundupPage({ roundup }: { roundup: Roundup }) {
  const others = roundups.filter((other) => other.path !== roundup.path);
  return (
    <MarketingPage page={roundup.page} closing="Try it with one task.">
      <Breadcrumbs
        items={[
          { name: "Lictory", href: "/" },
          { name: "Compare", href: compareIndexPath },
          { name: roundup.headline },
        ]}
      />
      <PageHeading
        title={roundup.headline}
        lead={roundup.intro}
        picture={
          pictures[roundup.path] ?? (
            <Dots
              art={scale}
              phone={scalePhone}
              first
              className="roundup-art"
            />
          )
        }
      >
        <Updated date={roundup.updated} reviewed={roundupReviewed(roundup)} />
      </PageHeading>

      {roundup.timeline ? (
        <section aria-label={roundup.timeline.title}>
          <ol className="page-timeline">
            {roundup.timeline.dates.map(({ date, label, body }) => (
              <li key={date}>
                <time dateTime={date}>{label}</time>
                <p>{body}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section aria-label="The tools side by side" className="page-table">
        <Table
          caption={roundup.headline}
          columns={[
            "Tool",
            "Best for",
            "Watch out for",
            ...roundup.columns.map((column) => glanceColumns[column]),
          ]}
          rows={roundup.entries.map((entry) => {
            const profile = product(entry.product);
            return [
              <a key="name" href={`#${headingId(profile.name)}`}>
                {profile.name}
              </a>,
              entry.bestFor,
              entry.limit,
              ...roundup.columns.map((column) => glanceValue(profile, column)),
            ];
          })}
        />
        <p className="page-note">{roundupMethod}</p>
      </section>

      <div className="page-section">
        {roundupGroups(roundup).map(({ name, entries }) =>
          name ? (
            <section
              key={name}
              aria-labelledby={`${headingId(name)}-title`}
              className="page-tools-group"
            >
              <h2 id={`${headingId(name)}-title`} className="site-display">
                {name}
              </h2>
              <Tools entries={entries} level="h3" />
            </section>
          ) : (
            <Tools key="all" entries={entries} level="h2" />
          ),
        )}
      </div>

      {roundup.sections.map(({ id, title, body }) => (
        <PageSection key={id} id={id} title={title} className="page-split">
          <Prose>{body}</Prose>
        </PageSection>
      ))}

      <Answers faqs={roundup.faqs} />
      <Sources products={roundupProducts(roundup)} />
      <nav aria-label="Keep reading">
        <LinkList
          links={[
            ...others.map((other) => ({
              href: other.path,
              title: other.headline,
            })),
            { href: compareIndexPath, title: "All comparisons" },
          ]}
        />
      </nav>

      <JsonLd data={roundupStructuredData(roundup)} />
    </MarketingPage>
  );
}

function Tools({
  entries,
  level: Heading,
}: {
  entries: readonly RoundupEntry[];
  level: "h2" | "h3";
}) {
  return (
    <div className="page-tools">
      {entries.map((entry) => {
        const { name, website } = product(entry.product);
        const compare = comparisons.find(
          (item) => item.product === entry.product,
        );
        return (
          <article key={entry.product} id={headingId(name)}>
            <Heading>{name}</Heading>
            <p>
              <Inline>{entry.summary}</Inline>
            </p>
            <p>
              {compare ? (
                <Link href={comparisonPath(compare)}>{compare.headline}</Link>
              ) : null}
              {entry.product === "lictory" ? (
                <Link href="/">What Lictory does</Link>
              ) : (
                <a href={website} rel="noopener nofollow">
                  Website<span className="sr-only"> of {name}</span>
                </a>
              )}
            </p>
          </article>
        );
      })}
    </div>
  );
}
