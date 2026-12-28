import { llmsBundles } from "@lictory/docs/lib/llms";

export const dynamic = "force-static";
export const dynamicParams = false;

export async function generateStaticParams() {
  return (await llmsBundles()).map(({ name }) => ({ bundle: name }));
}

export async function GET(
  _request: Request,
  { params }: RouteContext<"/llms/[bundle]">,
) {
  const { bundle } = await params;
  const document = (await llmsBundles()).find(({ name }) => name === bundle);
  if (!document) return new Response(null, { status: 404 });
  return new Response(document.text, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
