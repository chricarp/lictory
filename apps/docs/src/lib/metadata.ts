import type { Metadata } from "next";

import type { DocsPage } from "@lictory/docs/lib/markdown";
import { documentTitle } from "@lictory/docs/lib/sections";
import {
  indexableRobots,
  markdownPath,
  site,
  socialImage,
} from "@lictory/docs/lib/site";

export function pageMetadata(page: DocsPage): Metadata {
  const title = documentTitle(page);
  const { description } = page.data;
  const images = [socialImage];
  return {
    title: { absolute: title },
    description,
    robots: indexableRobots,
    alternates: {
      canonical: page.url,
      types: { "text/markdown": markdownPath(page.url) },
    },
    openGraph: {
      type: page.url === "/" ? "website" : "article",
      title,
      description,
      url: page.url,
      siteName: site.name,
      locale: "en_US",
      images,
    },
    twitter: { card: "summary_large_image", title, description, images },
  };
}
