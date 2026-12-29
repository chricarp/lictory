import { Dots } from "@lictory/ui/dots/dots";
import scroll from "@lictory/ui/dots/scroll.webp";
import scrollPhone from "@lictory/ui/dots/scroll-phone.webp";
import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  Breadcrumbs,
  MarketingPage,
  PageHeading,
  LinkList,
} from "@lictory/marketing/components/marketing/page";
import { guides } from "@lictory/marketing/content/guides";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl, publicPage } from "@lictory/marketing/lib/site";
import {
  publicPageStructuredData,
  webPageId,
} from "@lictory/marketing/lib/structured-data";

export const metadata = publicPageMetadata("/guides");

export default function GuidesPage() {
  const { title, description } = publicPage("/guides");
  return (
    <MarketingPage page="guide" closing="Try it with one task.">
      <Breadcrumbs
        items={[{ name: "Lictory", href: "/" }, { name: "Guides" }]}
      />
      <PageHeading
        title={title}
        lead={description}
        picture={
          <Dots art={scroll} phone={scrollPhone} first className="scroll" />
        }
      />
      <LinkList
        large
        links={guides.map((guide) => ({
          href: `/guides/${guide.slug}`,
          title: guide.headline,
          description: guide.description,
        }))}
      />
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
