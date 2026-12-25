import type { ReactNode } from "react";
import { highlight } from "fumadocs-core/highlight";
import { Callout } from "fumadocs-ui/components/callout";
import { Pre } from "fumadocs-ui/components/codeblock";
import { shiftForkNotice, shiftStatus } from "@lictory/ui/shift";
import {
  shiftCommands,
  type ShiftCommandName,
} from "@lictory/ui/shift-release";

import { TrackedCodeBlock } from "@lictory/docs/components/analytics";
import { shiftLinks, type ShiftLinkName } from "@lictory/docs/lib/shift";

/** A copyable command of a Shift release (packages/ui/src/shift-release.ts). */
export async function ShiftCommand({
  name,
  title,
}: {
  name: ShiftCommandName;
  title?: string;
}) {
  return highlight(shiftCommands[name], {
    lang: "sh",
    themes: { light: "github-light", dark: "github-dark" },
    defaultColor: false,
    components: {
      pre: (props) => (
        <TrackedCodeBlock title={title} surface="mdx">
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
      <p>{shiftStatus.tested} Not tried yet:</p>
      <ul>
        {shiftStatus.untried.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </Callout>
  );
}

export function ShiftForkNotice() {
  return <p>{shiftForkNotice}</p>;
}
