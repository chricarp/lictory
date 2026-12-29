import {
  Tabs as TabGroup,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "fumadocs-ui/components/tabs";
import type { ReactNode } from "react";

// Fumadocs builds a tab's id from its name and leaves all but the first space
// in it ("a-linux server"), which `aria-controls` reads as two ids.
const id = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");

/** `<Tabs items={["Linux", "macOS"]}>`, the first one open. */
export function Tabs({
  items,
  children,
}: {
  items: string[];
  children: ReactNode;
}) {
  return (
    <TabGroup defaultValue={id(items[0]!)}>
      <TabsList>
        {items.map((name) => (
          <TabsTrigger key={name} value={id(name)}>
            {name}
          </TabsTrigger>
        ))}
      </TabsList>
      {children}
    </TabGroup>
  );
}

export function Tab({
  value,
  children,
}: {
  value: string;
  children: ReactNode;
}) {
  // Every variant is in the page: without script they stand below each other,
  // each under its name (styles.css, `scripting: none`).
  return (
    <TabsContent value={id(value)} forceMount className="docs-tab">
      <p className="docs-tab-name">{value}</p>
      {children}
    </TabsContent>
  );
}
