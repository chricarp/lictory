import { Dots } from "@lictory/ui/dots/dots";
import scale from "@lictory/ui/dots/scale.webp";
import scalePhone from "@lictory/ui/dots/scale-phone.webp";
import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  Breadcrumbs,
  LinkList,
  MarketingPage,
  PageHeading,
  PageSection,
} from "@lictory/marketing/components/marketing/page";
import {
  compareIndexPath,
  comparisonPath,
  comparisons,
} from "@lictory/marketing/content/comparisons";
import { roundups } from "@lictory/marketing/content/roundups";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl, publicPage } from "@lictory/marketing/lib/site";
import {
  publicPageStructuredData,
  webPageId,
} from "@lictory/marketing/lib/structured-data";

export const metadata = publicPageMetadata(compareIndexPath);

const pages = [
  ...comparisons.map((item) => ({
    href: comparisonPath(item),
    title: item.headline,
    description: item.summary,
  })),
  ...roundups.map((item) => ({
    href: item.path,
    title: item.headline,
    description: item.summary,
  })),
];

export default function ComparePage() {
  const { title, description } = publicPage(compareIndexPath);
  return (
    <MarketingPage page="comparison" closing="Try it with one task.">
      <Breadcrumbs
        items={[{ name: "Lictory", href: "/" }, { name: "Compare" }]}
      />
      <PageHeading
        title={title}
        lead={description}
        picture={
          <Dots art={scale} phone={scalePhone} first className="scale" />
        }
      />
      <PageSection id="one" title="Side by side" className="page-split">
        <LinkList links={pages.slice(0, comparisons.length)} />
      </PageSection>
      <PageSection id="several" title="Choose a tool" className="page-split">
        <LinkList links={pages.slice(comparisons.length)} />
      </PageSection>
      <JsonLd
        data={publicPageStructuredData(compareIndexPath, {
          pageType: "CollectionPage",
          nodes: [
            {
              "@type": "ItemList",
              "@id": absoluteUrl(`${compareIndexPath}#list`),
              isPartOf: { "@id": webPageId(compareIndexPath) },
              itemListElement: pages.map((page, index) => ({
                "@type": "ListItem",
                position: index + 1,
                url: absoluteUrl(page.href),
                name: page.title,
              })),
            },
          ],
        })}
      />
    </MarketingPage>
  );
}
