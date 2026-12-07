import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

// Conventions of the platform's React code that a search can prove. Each
// rule names the fix; `knownOffenders` lists files that predate a rule and
// only shrinks.

const repository = join(import.meta.dirname, "../../..");
const roots = ["apps/platform/src", "packages/ui/src"];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.")
      ? [path]
      : [];
  });
}

const files = roots
  .flatMap((root) => sources(join(repository, root)))
  .map((path) => ({
    file: relative(repository, path).replaceAll("\\", "/"),
    text: readFileSync(path, "utf8"),
  }));

type Rule = {
  name: string;
  pattern: RegExp;
  fix: string;
  allowed?: string[];
  knownOffenders?: string[];
};

const rules: Rule[] = [
  {
    name: "hand-rolled ARIA widgets",
    // A JSX widget role or a selection state written by hand.
    pattern:
      /\srole="(menu|menuitem\w*|tab|tablist|radio|radiogroup|switch|checkbox|listbox|option|combobox|tree|treeitem|toolbar|dialog)"|<[a-z]+\b[^>]*\saria-(checked|selected)=/,
    fix: "Use the ui-sdk component (@lictory/ui/* first, then @ui-sdk/react/<component>) instead of writing role, aria-checked or aria-selected yourself.",
    // The Tiptap suggestion list at the caret: the editor owns its keys.
    allowed: ["apps/platform/src/components/editor/suggestions.tsx"],
  },
  {
    name: "desktop badge",
    pattern: /\.setBadge\(/,
    fix: "Return a badge with `dock` from the section's useBadge: the shell sums them, and lib/desktop-bridge.ts is the only caller of setBadge.",
    allowed: ["apps/platform/src/lib/desktop-bridge.ts"],
  },
  {
    name: "translucent focus rings",
    pattern: /\bfocus(-visible)?:ring-ring\/\d+/,
    fix: "Use `focus-ring` (or `focus-ring-inset` for full-bleed rows in a clipping container) with `outline-none`.",
    knownOffenders: [
      "apps/platform/src/components/claims/item-panels.tsx",
      "apps/platform/src/components/editor/toolbar.tsx",
      "apps/platform/src/components/intelligence/chat/chat-list.tsx",
      "apps/platform/src/components/spaces/space-home.tsx",
      "apps/platform/src/components/spaces/space-settings.tsx",
      "apps/platform/src/components/spaces/spaces-index.tsx",
    ],
  },
  {
    name: "!important",
    pattern: /!important/,
    fix: "Theme ui-sdk through its --ui-* tokens (packages/ui/src/ui-sdk.css) or give the part its own classes; never !important.",
  },
];

for (const rule of rules) {
  const matching = files
    .filter(({ text }) => rule.pattern.test(text))
    .map(({ file }) => file);
  const exempt = new Set([
    ...(rule.allowed ?? []),
    ...(rule.knownOffenders ?? []),
  ]);

  void test(`no ${rule.name}`, () => {
    assert.deepEqual(
      matching.filter((file) => !exempt.has(file)),
      [],
      rule.fix,
    );
  });

  if (rule.knownOffenders?.length)
    void test(`the ${rule.name} offenders list only shrinks`, () => {
      assert.deepEqual(
        rule.knownOffenders!.filter((file) => !matching.includes(file)),
        [],
        "These files follow the rule now: remove them from knownOffenders.",
      );
    });
}
