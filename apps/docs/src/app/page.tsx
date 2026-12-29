import { getMDXComponents } from "@lictory/docs/components/mdx";
import { StructuredData } from "@lictory/docs/components/structured-data";
import { pageMetadata } from "@lictory/docs/lib/metadata";
import { source } from "@lictory/docs/lib/source";

const page = source.getPage([])!;

export const metadata = pageMetadata(page);

/** content/docs/index.mdx, without the sidebar: the page lists everything. */
export default function HomePage() {
  const Content = page.data.body;
  return (
    <>
      <Content components={getMDXComponents()} />
      <StructuredData page={page} />
    </>
  );
}
