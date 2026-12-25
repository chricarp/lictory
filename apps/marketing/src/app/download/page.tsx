import Link from "next/link";

import {
  latestReleaseUrl,
  repositoryReleasesUrl,
} from "@lictory/core/release/downloads";
import { JsonLd } from "@lictory/marketing/components/json-ld";
import { DownloadHero } from "@lictory/marketing/components/download/download-hero";
import {
  Command,
  FileRow,
  Files,
  Lead,
  Section,
  textLink,
} from "@lictory/marketing/components/download/parts";
import {
  Breadcrumbs,
  MarketingPage,
  PageHeading,
  TryLictory,
} from "@lictory/marketing/components/marketing/page";
import {
  checksumFiles,
  desktopDownloads,
  desktopSystems,
  releaseFilesKnown,
  releaseName,
  releaseVersion,
  runnerBinaries,
  runnerFromSource,
  runnerInstallCommands,
  runnerInstallersAvailable,
  runnerScripts,
} from "@lictory/marketing/content/downloads";
import {
  desktopDocsUrl,
  downloadPath,
  runnerDocsUrl,
  shiftDownloadPath,
} from "@lictory/marketing/lib/get-started";
import { shift } from "@lictory/ui/shift";
import { publicPageMetadata } from "@lictory/marketing/lib/public-metadata";
import { absoluteUrl, publicPage } from "@lictory/marketing/lib/site";
import {
  publicPageStructuredData,
  schemaIds,
  webPageId,
} from "@lictory/marketing/lib/structured-data";

export const metadata = publicPageMetadata(downloadPath);

const runnerSource = (
  <div id="runner-source" className="mt-8 scroll-mt-24">
    <h3 className="text-lg font-medium">Build it from source</h3>
    <Lead>
      With{" "}
      <a href="https://bun.sh" className={textLink}>
        Bun
      </a>{" "}
      and git. The binary lands in <code>apps/runner/dist</code>; register it
      with the token from <strong>Factory → Runners</strong>:{" "}
      <code>
        lictory-runner register --url &lt;server&gt; --token &lt;token&gt;
      </code>
      .
    </Lead>
    <Command>{runnerFromSource}</Command>
  </div>
);

const fromSource = (
  <a href="#runner-source" className={textLink}>
    Build it from source
  </a>
);

export default function DownloadPage() {
  const { title, description } = publicPage(downloadPath);
  return (
    <MarketingPage page="download">
      <Breadcrumbs
        items={[{ name: "Lictory", href: "/" }, { name: "Download" }]}
      />
      <PageHeading title={title} lead={description} />
      <DownloadHero />
      <p className="mt-4 text-[13px] leading-6 text-muted-foreground">
        Every link downloads the newest stable release
        {releaseVersion ? ` (${releaseVersion})` : ""} from GitHub.{" "}
        {/* How the site was built is not the visitor's concern: a build
            without the release's file list (local, the browser suite) only
            offers the release page to check what it carries. */}
        <a href={latestReleaseUrl} className={textLink}>
          {releaseFilesKnown ? "What changed in it" : "See what it carries"}
        </a>
      </p>
      <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
        {shift.name}, which runs coding agents on your servers, has{" "}
        <Link href={shiftDownloadPath} className={textLink}>
          its own downloads
        </Link>
        .
      </p>

      <Section id="desktop" title="Desktop app">
        <Lead>
          Your Lictory servers in one window, with native notifications and{" "}
          <code>lictory://</code> links.{" "}
          <a href={desktopDocsUrl} className={textLink}>
            Install and connect it
          </a>
        </Lead>
        {desktopSystems.map(({ os, name }) => (
          <div key={os} className="mt-8">
            <h3 className="text-lg font-medium">{name}</h3>
            <Files>
              {desktopDownloads
                .filter((download) => download.os === os)
                .map((download) => (
                  <FileRow
                    page="download"
                    key={download.id}
                    {...download}
                    missing={
                      <a href={desktopDocsUrl} className={textLink}>
                        Use Lictory in the browser
                      </a>
                    }
                  />
                ))}
            </Files>
          </div>
        ))}
      </Section>

      <Section id="runner" title="lictory-runner">
        <Lead>
          Runs your agents’ sessions. The command in{" "}
          <strong>Factory → Runners</strong> installs your server’s version and
          registers the runner in one step.
          {runnerInstallersAvailable
            ? " Or install the newest stable release by hand:"
            : null}
        </Lead>
        {runnerInstallersAvailable ? (
          <>
            {runnerInstallCommands.map(({ id, label, shell, command }) => (
              <div key={id} className="mt-6">
                <h3 className="text-[15px] font-medium">
                  {label}{" "}
                  <span className="font-normal text-muted-foreground">
                    ({shell})
                  </span>
                </h3>
                <Command>{command}</Command>
              </div>
            ))}
            <Lead>
              The installer verifies the checksum.{" "}
              <a href={runnerDocsUrl} className={textLink}>
                Register and run a runner
              </a>
            </Lead>
          </>
        ) : (
          <Lead>
            {releaseName} has no runner files yet. Build the runner from source.
          </Lead>
        )}
        {/* The one path that works when the release has no runner files
            comes first then, not under a list of files it lacks. */}
        {runnerInstallersAvailable ? null : runnerSource}
        <div className="mt-8">
          <h3 className="text-lg font-medium">Binaries and installers</h3>
          <Files>
            {[...runnerBinaries, ...runnerScripts].map((file) => (
              <FileRow
                page="download"
                key={file.file}
                {...file}
                missing={fromSource}
              />
            ))}
          </Files>
        </div>
        {runnerInstallersAvailable ? runnerSource : null}
      </Section>

      <Section id="verify" title="Check a download">
        <Lead>
          <code>SHA256SUMS</code> lists every file’s SHA-256, signed by the
          release workflow. In your download folder:
        </Lead>
        <Command>sha256sum --check --ignore-missing SHA256SUMS</Command>
        <Files>
          {checksumFiles.map((file) => (
            <FileRow page="download" key={file.file} {...file} />
          ))}
        </Files>
        <Lead>
          <a href={latestReleaseUrl} className={textLink}>
            Release notes of the newest release
          </a>{" "}
          ·{" "}
          <a href={repositoryReleasesUrl} className={textLink}>
            Every release, including nightlies
          </a>
        </Lead>
      </Section>

      <TryLictory page="download" title="No Lictory server yet?">
        The app and runners connect to your team’s Lictory server. Try Lictory
        on your computer first.
      </TryLictory>
      <JsonLd
        data={publicPageStructuredData(downloadPath, {
          nodes: [
            {
              "@type": "SoftwareApplication",
              "@id": absoluteUrl(`${downloadPath}#desktop-app`),
              name: "Lictory desktop app",
              description:
                "The Lictory desktop app: your team’s Lictory servers in one window, with native notifications, a badge and lictory:// links.",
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
