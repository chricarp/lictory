import { notFound } from "next/navigation";

import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  Article,
  Breadcrumbs,
  LinkList,
  markdownContents,
  MarketingPage,
  PageHeading,
  Prose,
  TryLictory,
  Updated,
} from "@lictory/marketing/components/marketing/page";
import { guide as findGuide, guides } from "@lictory/marketing/content/guides";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl } from "@lictory/marketing/lib/site";
import {
  publicPageStructuredData,
  schemaIds,
  webPageId,
} from "@lictory/marketing/lib/structured-data";
import { Scene } from "@lictory/ui/scenes/scene";

export const dynamicParams = false;

export function generateStaticParams() {
  return guides.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/guides/[slug]">) {
  const { slug } = await params;
  return publicPageMetadata(`/guides/${slug}`, {
    type: "article",
    ownImage: true,
  });
}

export default async function GuidePage({
  params,
}: PageProps<"/guides/[slug]">) {
  const { slug } = await params;
  const guide = findGuide(slug);
  if (!guide) notFound();
  const path = `/guides/${guide.slug}`;
  const related = guides.filter((other) => other.slug !== guide.slug);
  return (
    <MarketingPage page="guide">
      <Breadcrumbs
        items={[
          { name: "Lictory", href: "/" },
          { name: "Guides", href: "/guides" },
          { name: guide.headline },
        ]}
      />
      <div className="page-guide-head">
        <PageHeading title={guide.headline} lead={guide.answer}>
          <Updated date={guide.updated} />
        </PageHeading>
        <div className="page-picture">
          <Scene name={guide.scene} title field="light" />
        </div>
      </div>
      <Article
        label={`${guide.headline} contents`}
        contents={markdownContents(guide.body)}
      >
        <Prose>{guide.body}</Prose>
      </Article>
      <TryLictory page="guide" />
      <nav aria-label="More guides">
        <LinkList
          links={related.map((other) => ({
            href: `/guides/${other.slug}`,
            title: other.headline,
          }))}
        />
      </nav>
      <JsonLd
        data={publicPageStructuredData(path, {
          nodes: [
            {
              "@type": "Article",
              "@id": absoluteUrl(`${path}#article`),
              headline: guide.title,
              description: guide.description,
              inLanguage: "en",
              datePublished: guide.published,
              dateModified: guide.updated,
              image: absoluteUrl(`${path}/opengraph-image`),
              mainEntityOfPage: { "@id": webPageId(path) },
              author: { "@id": schemaIds.organization },
              publisher: { "@id": schemaIds.organization },
            },
          ],
        })}
      />
    </MarketingPage>
  );
}
