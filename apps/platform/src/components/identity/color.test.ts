import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentColor,
  identityColor,
  identityPalette,
} from "@lictory/ui/identity-color";
import { contrast, mix, over, themes } from "@lictory/ui/tokens";
import { personColor } from "@lictory/platform/components/spaces/editor/colors";

void test("a person's color is the same every time it is asked for", () => {
  const id = "7a0e3c1d-5b2f-4e8a-9c6d-1f2e3a4b5c6d";
  const first = identityColor(id);
  for (let i = 0; i < 10; i++) assert.equal(identityColor(id), first);
  // Pinned: a release must not repaint everyone.
  assert.equal(identityColor("ada"), identityPalette[3]);
  assert.equal(identityColor("ben"), identityPalette[2]);
  // Live-editor carets share the same color as the person's avatar.
  assert.equal(personColor(id), identityColor(id));
  assert.equal(personColor("ada"), identityColor("ada"));
});

void test("colors come from the palette and spread over it", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const color = identityColor(`user-${i}`);
    assert.ok((identityPalette as readonly string[]).includes(color));
    seen.add(color);
  }
  assert.equal(seen.size, identityPalette.length);
});

void test("agents are never drawn in the neutral slate", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) seen.add(agentColor(`agent-${i}`));
  assert.ok(!seen.has("#5f6b7a"));
  assert.equal(seen.size, identityPalette.length - 1);
  assert.equal(agentColor("forge"), agentColor("forge"));
});

void test("every palette color keeps white initials at 4.5:1", () => {
  for (const color of identityPalette)
    assert.ok(contrast("#ffffff", color) >= 4.5, color);
});

// Agent tiles mix the identity color into the card (`AgentAvatar`) with the
// per-mode `--identity-*` tokens. axe cannot read `color-mix()`, so the
// glyph's contrast on its tile is computed here from the stylesheet.
void test("an agent tile's glyph keeps 4.5:1 on its tile in every theme", () => {
  for (const { theme, mode, token } of themes) {
    const card = token("card");
    const toward = token("identity-toward");
    const tile = parseFloat(token("identity-tile")) / 100;
    const ink = parseFloat(token("identity-ink")) / 100;
    for (const color of identityPalette) {
      const background = mix(color, tile, card);
      const glyph = mix(color, ink, toward);
      const ratio = contrast(background, glyph);
      assert.ok(
        ratio >= 4.5,
        `${theme} ${mode} ${color}: ${ratio.toFixed(2)}:1`,
      );
    }
  }
});

// A placeholder is often the only thing saying what a field is for, so it
// holds 4.5:1 like any text on every surface a field sits on. Dark mode
// draws it as muted text at partial opacity, blended over the surface.
void test("placeholders keep 4.5:1 on every field surface in every theme", () => {
  for (const { theme, mode, token } of themes) {
    const muted = token("muted-foreground");
    const value = token("placeholder");
    const opacity = value.startsWith("#")
      ? 1
      : parseFloat(
          /var\(--muted-foreground\)\s+(\d+)%,\s*transparent/.exec(
            value,
          )?.[1] ?? "NaN",
        ) / 100;
    assert.ok(opacity > 0 && opacity <= 1, `${mode} placeholder: ${value}`);
    for (const surface of ["background", "card", "popover"]) {
      const under = token(surface);
      const shown = over(muted, opacity, under);
      const ratio = contrast(shown, under);
      assert.ok(
        ratio >= 4.5,
        `${theme} ${mode} on ${surface}: ${ratio.toFixed(2)}:1`,
      );
    }
  }
});
