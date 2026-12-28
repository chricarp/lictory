import Link from "next/link";

import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  Breadcrumbs,
  MarketingPage,
  PageHeading,
  TryLictory,
} from "@lictory/marketing/components/marketing/page";
import { guides } from "@lictory/marketing/content/guides";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl, publicPage } from "@lictory/marketing/lib/site";
import {
  publicPageStructuredData,
  webPageId,
} from "@lictory/marketing/lib/structured-data";
import { Scene } from "@lictory/ui/scenes/scene";

export const metadata = publicPageMetadata("/guides");

export default function GuidesPage() {
  const { title, description } = publicPage("/guides");
  return (
    <MarketingPage page="guide">
      <Breadcrumbs
        items={[{ name: "Lictory", href: "/" }, { name: "Guides" }]}
      />
      <PageHeading title={title} lead={description} />
      <ul className="page-cards page-guides">
        {guides.map((guide) => (
          <li key={guide.slug}>
            <Link href={`/guides/${guide.slug}`}>
              <div className="page-picture">
                <Scene name={guide.scene} field="light" />
              </div>
              <h2>{guide.headline}</h2>
              <p>{guide.description}</p>
            </Link>
          </li>
        ))}
      </ul>
      <TryLictory page="guide" />
      <JsonLd
        data={publicPageStructuredData("/guides", {
          pageType: "CollectionPage",
          nodes: [
            {
              "@type": "ItemList",
              "@id": absoluteUrl("/guides#list"),
              isPartOf: { "@id": webPageId("/guides") },
              itemListElement: guides.map((guide, index) => ({
                "@type": "ListItem",
                position: index + 1,
                url: absoluteUrl(`/guides/${guide.slug}`),
                name: guide.title,
              })),
            },
          ],
        })}
      />
    </MarketingPage>
  );
}
