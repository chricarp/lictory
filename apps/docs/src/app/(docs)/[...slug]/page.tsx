import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  DocsBody,
  DocsDescription,
  DocsTitle,
} from "fumadocs-ui/layouts/docs/page";
import { createRelativeLink } from "fumadocs-ui/mdx";

import { DocumentationPage } from "@lictory/docs/components/documentation-page";
import { getMDXComponents } from "@lictory/docs/components/mdx";
import { PageActions } from "@lictory/docs/components/page-actions";
import { StructuredData } from "@lictory/docs/components/structured-data";
import { pageMetadata } from "@lictory/docs/lib/metadata";
import { assistantLinks, markdownPath } from "@lictory/docs/lib/site";
import { source } from "@lictory/docs/lib/source";

export default async function Page(props: PageProps<"/[...slug]">) {
  const { slug } = await props.params;
  const page = source.getPage(slug);
  if (!page) notFound();
  const Content = page.data.body;
  return (
    <DocumentationPage toc={page.data.toc}>
      <header className="docs-header">
        <DocsTitle className="docs-title">{page.data.title}</DocsTitle>
        <PageActions
          markdown={markdownPath(page.url)}
          links={assistantLinks(page.url)}
        />
        <DocsDescription className="docs-lede">
          {page.data.description}
        </DocsDescription>
      </header>
      <DocsBody className="docs-body">
        <Content
          components={getMDXComponents({ a: createRelativeLink(source, page) })}
        />
      </DocsBody>
      <StructuredData page={page} />
    </DocumentationPage>
  );
}

export function generateStaticParams() {
  // The home page is app/page.tsx.
  return source.generateParams().filter(({ slug }) => slug.length > 0);
}

export async function generateMetadata(
  props: PageProps<"/[...slug]">,
): Promise<Metadata> {
  const { slug } = await props.params;
  const page = source.getPage(slug);
  if (!page) notFound();
  return pageMetadata(page);
}
