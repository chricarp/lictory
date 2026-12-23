import type { ReactNode } from "react";
import { highlight } from "fumadocs-core/highlight";
import { Callout } from "fumadocs-ui/components/callout";
import { Pre } from "fumadocs-ui/components/codeblock";
import { shiftForkNotice, shiftStatus } from "@lictory/ui/shift";

import { TrackedCodeBlock } from "@lictory/docs/components/analytics";
import {
  shiftCommands,
  shiftLinks,
  shiftNoRelease,
  shiftNoReleaseNote,
  type ShiftCommandName,
  type ShiftLinkName,
} from "@lictory/docs/lib/shift";

/** A copyable block that names Shift's repository or images (lib/shift.ts). */
export async function ShiftCommand({
  name,
  title,
}: {
  name: ShiftCommandName;
  title?: string;
}) {
  const { code, lang } = shiftCommands[name];
  return highlight(code, {
    lang,
    themes: { light: "github-light", dark: "github-dark" },
    defaultColor: false,
    components: {
      pre: (props) => (
        <TrackedCodeBlock
          title={[title, shiftNoRelease].filter(Boolean).join(" · ")}
          surface="mdx"
        >
          <Pre {...props} />
        </TrackedCodeBlock>
      ),
    },
  });
}

export function ShiftLink({
  to,
  children,
}: {
  to: ShiftLinkName;
  children: ReactNode;
}) {
  return <a href={shiftLinks[to]}>{children}</a>;
}

/** What has not been tried yet, from the constant the website shows too. */
export function ShiftStatus() {
  return (
    <Callout type="warn" title={shiftStatus.summary}>
      <p>{shiftStatus.tested} Still missing:</p>
      <ul>
        {shiftStatus.untried.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </Callout>
  );
}

/** On every page with commands, until there is something to run them on. */
export function ShiftNoRelease() {
  return (
    <Callout type="warn" title={shiftNoRelease}>
      {shiftNoReleaseNote}
    </Callout>
  );
}

export function ShiftForkNotice() {
  return <p>{shiftForkNotice}</p>;
}
