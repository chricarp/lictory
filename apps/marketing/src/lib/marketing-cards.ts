import { comparison as findComparison } from "@lictory/marketing/content/comparisons";
import { guide as findGuide } from "@lictory/marketing/content/guides";
import { roundup as findRoundup } from "@lictory/marketing/content/roundups";
import { ogCard } from "@lictory/marketing/lib/og-card";
import { siteUrl } from "@lictory/marketing/lib/site";

// Social cards for public guides and comparisons, built from their public copy.

const host = new URL(siteUrl).host;

export function guideCard(slug: string) {
  return ogCard({
    title: findGuide(slug)!.headline,
    footer: `${host}/guides`,
    picture: "guide",
  });
}

export function comparisonCard(slug: string) {
  return ogCard({
    title: findComparison(slug)!.headline,
    footer: `${host}/compare`,
    picture: "parts",
  });
}

export function roundupCard(path: string) {
  return ogCard({
    title: findRoundup(path)!.headline,
    footer: host,
    picture: "choice",
  });
}
