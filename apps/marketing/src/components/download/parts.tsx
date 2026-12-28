import { Download } from "lucide-react";

import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import {
  releaseName,
  type ReleaseFile,
} from "@lictory/marketing/content/downloads";

/**
 * One file: a plain link to it, what it is and its name, or why there is no
 * link (the release does not carry it, so the link would 404).
 */
export function FileLink({
  label,
  detail,
  file,
  href,
  available,
}: ReleaseFile & { detail?: string }) {
  return (
    <li>
      {available ? (
        <TrackedLink
          href={href}
          tracking={{ cta: "download", placement: "list", page: "download" }}
        >
          <Download aria-hidden />
          {label}
        </TrackedLink>
      ) : (
        <b>{label}</b>
      )}
      {available ? (
        detail && <p>{detail}</p>
      ) : (
        <p>Not in {releaseName}. Use Lictory in the browser.</p>
      )}
      <code>{file}</code>
    </li>
  );
}
