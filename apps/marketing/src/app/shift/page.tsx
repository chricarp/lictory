import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  shiftControls,
  shiftFaqs,
  shiftHero,
} from "@lictory/marketing/components/shift/content";
import { ShiftPage } from "@lictory/marketing/components/shift/shift-page";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl } from "@lictory/marketing/lib/site";
import {
  faqNode,
  publicPageStructuredData,
  schemaIds,
} from "@lictory/marketing/lib/structured-data";
import { shift } from "@lictory/ui/shift";

export const metadata = publicPageMetadata(shift.path, { ownImage: true });

// No offer: there is no release to get yet.
const softwareNode = {
  "@type": "SoftwareApplication",
  "@id": absoluteUrl(`${shift.path}#software`),
  name: shift.name,
  url: absoluteUrl(shift.path),
  description: shiftHero.lead,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Linux (server, Docker); used in a web browser",
  license: "https://opensource.org/license/mit",
  isAccessibleForFree: true,
  publisher: { "@id": schemaIds.organization },
  featureList: shiftControls.map(({ title, body }) => `${title}: ${body}`),
};

export default function Page() {
  return (
    <>
      <ShiftPage />
      <JsonLd
        data={publicPageStructuredData(shift.path, {
          nodes: [softwareNode, faqNode(shift.path, shiftFaqs)],
        })}
      />
    </>
  );
}
