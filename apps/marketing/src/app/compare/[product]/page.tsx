import { notFound } from "next/navigation";

import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  CapabilityValue,
  Sources,
} from "@lictory/marketing/components/marketing/comparison-parts";
import {
  Answers,
  Breadcrumbs,
  LinkList,
  MarketingPage,
  PageHeading,
  PageSection,
  TryLictory,
  Updated,
} from "@lictory/marketing/components/marketing/page";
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
import { Scene } from "@lictory/ui/scenes/scene";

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
    <MarketingPage page="comparison">
      <Breadcrumbs
        items={[
          { name: "Lictory", href: "/" },
          { name: "Compare", href: compareIndexPath },
          { name: item.headline },
        ]}
      />
      <PageHeading title={item.headline} lead={item.intro}>
        <Updated date={item.updated} reviewed={comparisonReviewed(item)} />
      </PageHeading>

      <div className="page-choose">
        <Choice name="Lictory" reasons={item.choose.lictory} />
        <Choice name={item.competitor} reasons={item.choose.competitor} />
      </div>

      <PageSection id="table" title="What is different">
        <Differences item={item} />
      </PageSection>

      <PageSection id="differences" title="Why it matters">
        <ul className="page-cards">
          {item.differences.map(({ scene, title, body }) => (
            <li key={title}>
              <div className="page-picture">
                <Scene name={scene} field="light" />
              </div>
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
      <TryLictory page="comparison" />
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
  const own = name === "Lictory";
  return (
    <section
      aria-label={`Choose ${name} if`}
      className="page-field"
      data-own={own || undefined}
    >
      {own ? <Scene name="trio" field="light" /> : null}
      <h2>Choose {name} if</h2>
      <ul>
        {reasons.map((reason) => (
          <li key={reason}>{reason}</li>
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
