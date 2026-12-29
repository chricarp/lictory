import { notFound } from "next/navigation";

import { llmsIndex } from "@lictory/marketing/lib/llms";
import {
  markdownDocument,
  markdownPages,
} from "@lictory/marketing/lib/markdown";
import { absoluteUrl } from "@lictory/marketing/lib/site";

// Served at `<page>.md` through rewrites in next.config.ts. The HTML page is
// declared canonical so search engines index it rather than this copy.

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return ["/index", ...markdownPages].map((path) => ({
    path: `${path}.md`.split("/").filter(Boolean),
  }));
}

export async function GET(
  _request: Request,
  { params }: RouteContext<"/markdown/[...path]">,
) {
  const { path: segments } = await params;
  const path = `/${segments.join("/")}`.replace(/\.md$/, "");
  // The home page in Markdown is the same index as /llms.txt.
  const document = path === "/index" ? llmsIndex() : markdownDocument(path);
  if (!document) notFound();
  return new Response(document, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${absoluteUrl(path)}>; rel="canonical"`,
    },
  });
}
