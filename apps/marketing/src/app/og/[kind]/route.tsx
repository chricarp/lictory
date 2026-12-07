import { ogCard } from "@lictory/marketing/lib/og-card";
import { heroTitle } from "@lictory/marketing/components/landing/content";
import { previewLabels } from "@lictory/marketing/lib/social-preview";
import { siteCardTagline, siteUrl } from "@lictory/marketing/lib/site";

export const dynamic = "force-static";
export function generateStaticParams() {
  return ["marketing", ...Object.keys(previewLabels)].map((kind) => ({ kind }));
}
export const dynamicParams = false;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string }> },
) {
  const { kind } = await params;
  if (kind !== "marketing" && !Object.hasOwn(previewLabels, kind))
    return new Response(null, { status: 404 });
  const marketing = kind === "marketing";
  return ogCard({
    eyebrow: marketing
      ? "Open source (MIT) · Self-hosted"
      : "Shared work · Private details",
    title: marketing
      ? heroTitle
      : `${previewLabels[kind as keyof typeof previewLabels]} in Lictory`,
    // 84 px puts "People decide." on its own line.
    titleSize: marketing ? 84 : 72,
    subtitle: marketing
      ? "Talk, specify, plan, build, review and ship: your team and its agents in one product, on your own server."
      : "Sign in with an account that has access to see the details.",
    footer: marketing
      ? ["Talk → Agree → Build → Ship", new URL(siteUrl).host]
      : [siteCardTagline, "Access stays with your team."],
    headers: {
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
