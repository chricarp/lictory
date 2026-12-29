import type { DocsPage } from "@lictory/docs/lib/markdown";
import {
  pageStructuredData,
  serializeJsonLd,
} from "@lictory/docs/lib/structured-data";

export function StructuredData({ page }: { page: DocsPage }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: serializeJsonLd(pageStructuredData(page)),
      }}
    />
  );
}
