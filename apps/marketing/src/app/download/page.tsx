import {
  latestReleaseUrl,
  repositoryReleasesUrl,
} from "@lictory/core/release/downloads";
import { Dots } from "@lictory/ui/dots/dots";
import turn from "@lictory/ui/dots/turn.webp";
import turnPhone from "@lictory/ui/dots/turn-phone.webp";
import { DownloadHero } from "@lictory/marketing/components/download/download-hero";
import { FileLink } from "@lictory/marketing/components/download/parts";
import { JsonLd } from "@lictory/marketing/components/json-ld";
import {
  Breadcrumbs,
  MarketingPage,
  PageHeading,
  PageSection,
} from "@lictory/marketing/components/marketing/page";
import { DesktopWindow } from "@lictory/marketing/components/marketing/views";
import {
  checksumFiles,
  desktopDownloads,
  desktopSystems,
  releaseFilesKnown,
  releaseVersion,
} from "@lictory/marketing/content/downloads";
import {
  desktopDocsUrl,
  downloadPath,
} from "@lictory/marketing/lib/get-started";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl, publicPage } from "@lictory/marketing/lib/site";
import {
  publicPageStructuredData,
  schemaIds,
  webPageId,
} from "@lictory/marketing/lib/structured-data";

export const metadata = publicPageMetadata(downloadPath);

export default function DownloadPage() {
  const { title, description } = publicPage(downloadPath);
  return (
    <MarketingPage page="download" closing="No Lictory server yet?">
      <Breadcrumbs
        items={[{ name: "Lictory", href: "/" }, { name: "Download" }]}
      />
      <PageHeading
        title={title}
        lead={description}
        picture={
          <div className="page-desktop">
            <DesktopWindow />
            <Dots art={turn} phone={turnPhone} first />
          </div>
        }
      >
        <DownloadHero />
      </PageHeading>

      <PageSection id="files" title="Every file">
        <div className="page-row download-files">
          {desktopSystems.map(({ os, name }) => (
            <section key={os} aria-label={name} data-os={os}>
              <h3>{name}</h3>
              <ul>
                {desktopDownloads
                  .filter((download) => download.os === os)
                  .map((download) => (
                    <FileLink key={download.id} {...download} />
                  ))}
              </ul>
            </section>
          ))}
        </div>
        <p className="page-note">
          Every link downloads the newest stable release
          {releaseVersion ? ` (${releaseVersion})` : ""} from GitHub.{" "}
          {/* How the site was built is not the visitor's concern: a build
              without the release's file list (local, the browser suite) only
              offers the release page to check what it carries. */}
          <a href={latestReleaseUrl}>
            {releaseFilesKnown ? "What changed in it" : "See what it carries"}
          </a>
          {" · "}
          <a href={repositoryReleasesUrl}>
            All releases<span className="sr-only">, including nightlies</span>
          </a>
          {" · "}
          <a href={desktopDocsUrl}>How to install and connect</a>
        </p>
      </PageSection>

      <PageSection id="verify" title="Check a download" className="page-split">
        <div>
          <p className="page-lead">
            <code>SHA256SUMS</code> lists the checksum of every file, signed by
            the release workflow. Put it in your download folder and run:
          </p>
          <div className="page-command">
            <code>sha256sum --check --ignore-missing SHA256SUMS</code>
          </div>
          <p>
            On a Mac, use <code>shasum -a 256</code> in place of{" "}
            <code>sha256sum</code>.
          </p>
          <ul className="download-files">
            {checksumFiles.map((file) => (
              <FileLink key={file.file} {...file} />
            ))}
          </ul>
        </div>
      </PageSection>

      <JsonLd
        data={publicPageStructuredData(downloadPath, {
          nodes: [
            {
              "@type": "SoftwareApplication",
              "@id": absoluteUrl(`${downloadPath}#desktop-app`),
              name: "Lictory desktop app",
              description:
                "The Lictory desktop app: your team’s Lictory in a window of its own, with native notifications, a badge and lictory:// links.",
              applicationCategory: "BusinessApplication",
              operatingSystem: "macOS, Windows, Linux",
              downloadUrl: desktopDownloads
                .filter((download) => download.available)
                .map((download) => download.href),
              license: "https://opensource.org/license/mit",
              isAccessibleForFree: true,
              mainEntityOfPage: { "@id": webPageId(downloadPath) },
              publisher: { "@id": schemaIds.organization },
            },
          ],
        })}
      />
    </MarketingPage>
  );
}
