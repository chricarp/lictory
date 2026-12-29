import { DocsFrame } from "@lictory/docs/components/docs-frame";

export default function ArticleLayout({ children }: LayoutProps<"/">) {
  return <DocsFrame>{children}</DocsFrame>;
}
