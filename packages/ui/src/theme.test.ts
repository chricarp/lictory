import assert from "node:assert/strict";
import { test } from "node:test";
import { palette } from "@lictory/core/branding/palette";
import { THEMES } from "@lictory/core/lib/appearance";
import {
  contrast,
  mix,
  over,
  personalThemes,
  themeContract,
  themes,
} from "@lictory/ui/tokens";

const surfaces = ["background", "card", "popover", "muted", "shell", "tray"];

void test("every selectable theme sets the same colors in light and dark", () => {
  for (const theme of THEMES.filter((name) => name !== "lictory"))
    for (const mode of ["light", "dark"] as const) {
      const block = personalThemes.find(
        (t) => t.theme === theme && t.mode === mode,
      );
      assert.ok(block, `${theme} has no ${mode} palette`);
      assert.deepEqual(
        Object.keys(block.own).sort(),
        themeContract,
        `${theme} ${mode}`,
      );
    }
});

// WCAG 1.4.3. Links, marks and status words sit on any surface, in every
// theme a person can choose.
void test("text, links and status colors keep 4.5:1 on every surface", () => {
  for (const { theme, mode, token } of themes)
    for (const name of [
      "foreground",
      "muted-foreground",
      "link",
      "info",
      "success",
      "warning",
      "destructive",
      "merged",
    ])
      for (const surface of surfaces) {
        const ratio = contrast(token(name), token(surface));
        assert.ok(
          ratio >= 4.5,
          `${theme} ${mode}: ${name} on ${surface} ${ratio.toFixed(2)}:1`,
        );
      }
});

void test("words on a colored plane keep 4.5:1", () => {
  for (const { theme, mode, token } of themes)
    for (const [text, plane] of [
      ["primary-foreground", "primary"],
      ["primary-foreground", "primary-hover"],
      ["destructive-foreground", "destructive"],
      ["accent-foreground", "accent"],
      ["foreground", "accent"],
      ["muted-foreground", "accent"],
      ["foreground", "sidebar-accent"],
      ["muted-foreground", "sidebar-accent"],
    ] as const) {
      const ratio = contrast(token(text), token(plane));
      assert.ok(
        ratio >= 4.5,
        `${theme} ${mode}: ${text} on ${plane} ${ratio.toFixed(2)}:1`,
      );
    }
});

void test("an action answers the pointer, and its label stays readable", () => {
  for (const { theme, mode, token } of themes) {
    const step = contrast(token("primary"), token("primary-hover"));
    assert.ok(step >= 1.1, `${theme} ${mode}: primary ${step.toFixed(2)}:1`);
    const share = /(\d+)%,\s*var\(--foreground\)/.exec(
      token("destructive-hover"),
    );
    assert.ok(share, "--destructive-hover");
    const hover = over(
      token("destructive"),
      Number(share[1]) / 100,
      token("foreground"),
    );
    const ratio = contrast(token("destructive-foreground"), hover);
    assert.ok(ratio >= 4.5, `${theme} ${mode}: ${ratio.toFixed(2)}:1`);
  }
});

// Chips, labels and notices: `bg-success/8 text-success-ink`, on any surface
// and on a row under the pointer.
void test("status words on their own tint keep 4.5:1", () => {
  for (const { theme, mode, token } of themes)
    for (const tone of [
      "info",
      "success",
      "warning",
      "destructive",
      "merged",
      "hue-blue",
      "hue-violet",
      "hue-pink",
      "hue-teal",
    ]) {
      const lean = /(\d+)%,\s*var\(--foreground\)/.exec(token(`${tone}-ink`));
      assert.ok(lean, `--${tone}-ink`);
      const ink = mix(token(tone), Number(lean[1]) / 100, token("foreground"));
      const share = tone.startsWith("hue-")
        ? 0.12
        : mode === "dark"
          ? 0.15
          : tone === "warning"
            ? 0.1
            : 0.08;
      for (const [surface, color] of [
        ["background", token("background")],
        ["card", token("card")],
        ["popover", token("popover")],
        ["a hovered row", over(token("muted"), 0.6, token("card"))],
      ] as const) {
        const tint = over(token(tone), share, color);
        const ratio = contrast(ink, tint);
        assert.ok(
          ratio >= 4.5,
          `${theme} ${mode}: ${tone} on its tint on ${surface} ${ratio.toFixed(2)}:1`,
        );
      }
    }
});

void test("the sign-in field carries white in every theme", () => {
  for (const { theme, mode, token } of themes) {
    const ratio = contrast("#ffffff", token("field"));
    assert.ok(ratio >= 4.5, `${theme} ${mode}: ${ratio.toFixed(2)}:1`);
  }
});

// WCAG 1.4.11: a person must be able to find where a field starts and ends,
// where they are and what has the focus.
void test("control edges, marks, chosen colors and focus keep 3:1 on every surface", () => {
  for (const { theme, mode, token } of themes)
    for (const name of [
      "input",
      "ring",
      "brand",
      "hue-blue",
      "hue-violet",
      "hue-pink",
      "hue-teal",
      "hue-orange",
    ])
      for (const surface of [...surfaces, "sidebar-accent"]) {
        if (name === "input" && surface === "sidebar-accent") continue;
        const ratio = contrast(token(name), token(surface));
        assert.ok(
          ratio >= 3,
          `${theme} ${mode}: ${name} on ${surface} ${ratio.toFixed(2)}:1`,
        );
      }
});

void test("a chart's colors keep 3:1 where a chart is drawn", () => {
  for (const { theme, mode, token } of themes)
    for (const slot of [1, 2, 3, 4, 5, 6])
      for (const surface of ["background", "card", "popover"]) {
        const ratio = contrast(token(`series-${slot}`), token(surface));
        assert.ok(
          ratio >= 3,
          `${theme} ${mode}: series-${slot} on ${surface} ${ratio.toFixed(2)}:1`,
        );
      }
});

void test("the palette outside the stylesheet is the stylesheet's", () => {
  for (const { mode, token } of themes.slice(0, 2)) {
    const colors = palette[mode];
    assert.deepEqual(colors, {
      primary: token("primary"),
      onPrimary: token("primary-foreground"),
      ground: token("lictory-ground"),
      paper: token("lictory-paper"),
      field: token("lictory-field"),
      text: token("lictory-text"),
      textQuiet: token("lictory-text-quiet"),
      link: token("lictory-link"),
      line: token("lictory-line"),
      rule: token("lictory-rule"),
    });
  }
});
