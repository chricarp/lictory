import { ogCard } from "@lictory/marketing/lib/og-card";
import { heroTitle } from "@lictory/marketing/components/landing/content";
import { previewLabels } from "@lictory/marketing/lib/social-preview";
import { openSource } from "@lictory/marketing/lib/open-source";
import { siteCardTagline } from "@lictory/marketing/lib/site";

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
  return ogCard({
    ...(kind === "marketing"
      ? {
          title: heroTitle,
          footer: openSource.eyebrow,
          picture: "parts",
        }
      : {
          title: `${previewLabels[kind as keyof typeof previewLabels]} in Lictory`,
          subtitle: "Sign in with an account that has access.",
          footer: siteCardTagline,
          picture: "together",
        }),
    headers: {
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
