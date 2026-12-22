import type { ReactNode } from "react";
import { highlight } from "fumadocs-core/highlight";
import { Callout } from "fumadocs-ui/components/callout";
import { Pre } from "fumadocs-ui/components/codeblock";
import { shiftForkNotice, shiftStatus } from "@lictory/ui/shift";

import { TrackedCodeBlock } from "@lictory/docs/components/analytics";
import {
  shiftCommands,
  shiftLinks,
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

/** What has not been proven yet, from the constant the website shows too. */
export function ShiftStatus() {
  return (
    <Callout type="warn" title={shiftStatus.summary}>
      <p>{shiftStatus.tested} Not yet proven:</p>
      <ul>
        {shiftStatus.unproven.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </Callout>
  );
}

export function ShiftForkNotice() {
  return <p>{shiftForkNotice}</p>;
}
