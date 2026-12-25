import Link from "next/link";

import {
  Command,
  FileRow,
  Files,
  Lead,
  Section,
  textLink,
} from "@lictory/marketing/components/download/parts";
import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  Breadcrumbs,
  MarketingPage,
  PageHeading,
} from "@lictory/marketing/components/marketing/page";
import { shiftTry } from "@lictory/marketing/components/shift/content";
import {
  shiftCheck,
  shiftCosignUrl,
  shiftGhUrl,
  shiftInstallGuideUrl,
  shiftServer,
  shiftTrial,
} from "@lictory/marketing/components/shift/download-content";
import {
  shiftDownloadPath,
  shiftPath,
} from "@lictory/marketing/lib/get-started";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { publicPage } from "@lictory/marketing/lib/site";
import { publicPageStructuredData } from "@lictory/marketing/lib/structured-data";
import { shift, shiftForkNotice, shiftStatus } from "@lictory/ui/shift";
import {
  shiftCommands,
  shiftFiles,
  shiftReleaseUrl,
} from "@lictory/ui/shift-release";

export const metadata = publicPageMetadata(shiftDownloadPath, {
  ownImage: true,
});

export default function ShiftDownloadPage() {
  const { title, description } = publicPage(shiftDownloadPath);
  return (
    <MarketingPage page="shift">
      <Breadcrumbs
        items={[
          { name: "Lictory", href: "/" },
          { name: shift.name, href: shiftPath },
          { name: "Download" },
        ]}
      />
      <PageHeading title={title} lead={description} />
      <p className="mt-4 text-[13px] leading-6 text-muted-foreground">
        {shiftStatus.summary}{" "}
        <Link href={`${shiftPath}#status`} className={textLink}>
          What has and has not been tried
        </Link>
      </p>

      <Section id="try" title={shiftTry.title}>
        <Lead>{shiftTry.lead}</Lead>
        <Command>{shiftCommands.try}</Command>
        <Lead>{shiftTrial.after}</Lead>
        <Lead>{shiftTrial.caution}</Lead>
        <Lead>To remove it:</Lead>
        <Command>{shiftCommands["try-remove"]}</Command>
      </Section>

      <Section id="server" title={shiftServer.title}>
        <Lead>{shiftServer.lead}</Lead>
        <dl className="mt-4 divide-y divide-border border-y border-border">
          {shiftServer.needs.map(({ title, body }) => (
            <div key={title} className="py-4 sm:flex sm:gap-6">
              <dt className="shrink-0 text-[15px] font-medium sm:w-24">
                {title}
              </dt>
              <dd className="mt-1 text-sm leading-6 text-muted-foreground sm:mt-0">
                {body}
              </dd>
            </div>
          ))}
        </dl>
        <Lead>{shiftServer.before}</Lead>
        <Command>{shiftCommands.install}</Command>
        <Lead>
          {shiftServer.after}{" "}
          <a href={shiftGhUrl} className={textLink}>
            Get gh
          </a>
        </Lead>
        <Lead>
          Next, save two keys and create the first owner:{" "}
          <a href={shiftInstallGuideUrl} className={textLink}>
            installation guide
          </a>
        </Lead>
      </Section>

      <Section id="files" title="Files">
        <Lead>
          Every link downloads from the{" "}
          <a href={shiftReleaseUrl} className={textLink}>
            newest stable release
          </a>
          .
        </Lead>
        <Files>
          {[...shiftFiles.installation, ...shiftFiles.proof].map((file) => (
            <FileRow page="shift" key={file.file} {...file} />
          ))}
        </Files>
      </Section>

      <Section id="check" title={shiftCheck.title}>
        <Lead>{shiftCheck.checksums}</Lead>
        <Command>{shiftCommands.checksums}</Command>
        <Lead>{shiftCheck.attestation}</Lead>
        <Command>{shiftCommands.verify}</Command>
        <Lead>
          <a href={shiftCosignUrl} className={textLink}>
            With cosign instead
          </a>
        </Lead>
      </Section>

      <p className="mt-16 text-[13px] leading-6 text-muted-foreground">
        {shiftForkNotice}
      </p>
      <JsonLd data={publicPageStructuredData(shiftDownloadPath)} />
    </MarketingPage>
  );
}
