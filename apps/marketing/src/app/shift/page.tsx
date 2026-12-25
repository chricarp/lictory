import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  shiftFaqs,
  shiftHero,
  shiftProofs,
  shiftWork,
} from "@lictory/marketing/components/shift/content";
import { ShiftPage } from "@lictory/marketing/components/shift/shift-page";
import { shiftDownloadPath } from "@lictory/marketing/lib/get-started";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl } from "@lictory/marketing/lib/site";
import {
  faqNode,
  publicPageStructuredData,
  schemaIds,
} from "@lictory/marketing/lib/structured-data";
import { shift } from "@lictory/ui/shift";

export const metadata = publicPageMetadata(shift.path, { ownImage: true });

const softwareNode = {
  "@type": "SoftwareApplication",
  "@id": absoluteUrl(`${shift.path}#software`),
  name: shift.name,
  url: absoluteUrl(shift.path),
  description: `${shiftHero.title} ${shiftHero.promise}`,
  applicationCategory: "DeveloperApplication",
  operatingSystem: "Linux (server, Docker); used in a web browser",
  license: "https://opensource.org/license/mit",
  isAccessibleForFree: true,
  downloadUrl: absoluteUrl(shiftDownloadPath),
  publisher: { "@id": schemaIds.organization },
  featureList: [...shiftWork, ...Object.values(shiftProofs)].map(
    ({ body }) => body,
  ),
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
