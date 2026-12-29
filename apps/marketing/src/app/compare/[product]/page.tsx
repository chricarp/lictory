import { notFound } from "next/navigation";

import { JsonLd } from "@lictory/marketing/components/json-ld";
import { CompareHero } from "@lictory/marketing/components/marketing/compare-hero";
import {
  CapabilityValue,
  Sources,
} from "@lictory/marketing/components/marketing/comparison-parts";
import {
  Answers,
  LinkList,
  MarketingPage,
  PageSection,
  Updated,
} from "@lictory/marketing/components/marketing/page";
import {
  ProductView,
  Tick,
} from "@lictory/marketing/components/marketing/views";
import {
  capabilityCell,
  capabilityNote,
  capabilityRows,
  compareIndexPath,
  comparison as findComparison,
  comparisonReviewed,
  comparisons,
  competitorProfiles,
  factRows,
  type Comparison,
} from "@lictory/marketing/content/comparisons";
import { roundups } from "@lictory/marketing/content/roundups";
import { comparisonStructuredData } from "@lictory/marketing/lib/comparison-structured-data";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";

export const dynamicParams = false;

export function generateStaticParams() {
  return comparisons.map(({ slug }) => ({ product: slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/compare/[product]">) {
  const { product } = await params;
  return publicPageMetadata(`/compare/${product}`, { ownImage: true });
}

export default async function ComparisonPage({
  params,
}: PageProps<"/compare/[product]">) {
  const { product } = await params;
  const item = findComparison(product);
  if (!item) notFound();
  // Roundups that include this competitor.
  const related = roundups.filter((roundup) =>
    roundup.entries.some((entry) => entry.product === item.product),
  );
  return (
    <MarketingPage
      page="comparison"
      hero={<CompareHero item={item} />}
      field="blue"
      closing="Try it with one task."
    >
      <div className="page-choose">
        <Choice name="Lictory" reasons={item.choose.lictory} />
        <Choice name={item.competitor} reasons={item.choose.competitor} />
      </div>

      <PageSection id="table" title="What is different">
        <Differences item={item} />
        <Updated date={item.updated} reviewed={comparisonReviewed(item)} />
      </PageSection>

      <PageSection id="differences" title="Why it matters">
        <ul className="page-cards">
          {item.differences.map(({ view, title, body }) => (
            <li key={title}>
              <ProductView name={view} />
              <h3>{title}</h3>
              <p>{body}</p>
            </li>
          ))}
        </ul>
      </PageSection>

      <PageSection
        id="better-fit"
        title={
          item.alsoProducts
            ? `When ${item.competitor} fit better`
            : `When ${item.competitor} is the better fit`
        }
        className="page-split"
      >
        <p className="page-lead">{item.betterFit}</p>
      </PageSection>

      <Answers faqs={item.faqs} />
      <Sources products={competitorProfiles(item)} />
      <nav aria-label="Keep reading">
        <LinkList
          links={[
            ...related.map((roundup) => ({
              href: roundup.path,
              title: roundup.headline,
            })),
            { href: compareIndexPath, title: "All comparisons" },
          ]}
        />
      </nav>

      <JsonLd data={comparisonStructuredData(item)} />
    </MarketingPage>
  );
}

function Choice({
  name,
  reasons,
}: {
  name: string;
  reasons: readonly string[];
}) {
  return (
    <section
      aria-label={`Choose ${name} if`}
      data-own={name === "Lictory" || undefined}
    >
      <h2>Choose {name} if</h2>
      <ul>
        {reasons.map((reason) => (
          <li key={reason}>
            <Tick />
            {reason}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Differences({ item }: { item: Comparison }) {
  const { differences, shared } = capabilityRows(item);
  return (
    <>
      <table className="versus">
        <caption className="sr-only">
          Lictory compared with {item.competitor}
        </caption>
        <thead>
          <tr>
            <td />
            <th scope="col">Lictory</th>
            <th scope="col">{item.competitor}</th>
          </tr>
        </thead>
        <tbody>
          {differences.map((row) => (
            <tr key={row.feature}>
              <th scope="row">{row.feature}</th>
              <td>
                <CapabilityValue value={row.lictory} />
              </td>
              <td>
                <CapabilityValue value={row.competitor} />
              </td>
            </tr>
          ))}
          {factRows(item).map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.lictory}</td>
              <td>
                {row.competitor.map(({ name, value }) => (
                  <p key={value}>
                    {name ? `${name}: ` : null}
                    {value}
                  </p>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="page-both">
        <b>Both have:</b>{" "}
        {shared
          .map((row) => {
            const { detail } = capabilityCell(row.competitor);
            return detail
              ? `${row.feature} (${item.competitor}: ${detail})`
              : row.feature;
          })
          .join(" · ")}
      </p>
      <p className="page-note">{capabilityNote(item)}</p>
    </>
  );
}
