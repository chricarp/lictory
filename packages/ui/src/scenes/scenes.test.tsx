import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { drawings, type SceneName } from "@lictory/ui/scenes/drawings";
import { Scene } from "@lictory/ui/scenes/scene";

const names = Object.keys(drawings) as SceneName[];

for (const name of names) {
  void test(`the ${name} scene draws finite shapes and defines what it refers to`, () => {
    const markup = renderToStaticMarkup(<Scene name={name} />);
    assert.doesNotMatch(markup, /NaN|undefined|Infinity/);
    const ids = [...markup.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id!);
    assert.equal(new Set(ids).size, ids.length);
    for (const [, id] of markup.matchAll(/url\(#([^)]+)\)/g))
      assert.ok(ids.includes(id!), id);
    // The same markup on every render: a page's HTML does not change by itself.
    assert.equal(renderToStaticMarkup(<Scene name={name} />), markup);
  });
}

void test("no two scenes share an id, so a page can show several", () => {
  const ids = names.flatMap((name) =>
    [
      ...renderToStaticMarkup(<Scene name={name} />).matchAll(/ id="([^"]+)"/g),
    ].map(([, id]) => id),
  );
  assert.equal(new Set(ids).size, ids.length);
});

void test("a scene is decoration until it has a title", () => {
  assert.match(
    renderToStaticMarkup(<Scene name="gate" />),
    /aria-hidden="true"/,
  );
  const picture = renderToStaticMarkup(<Scene name="gate" title="A gate" />);
  assert.match(picture, /role="img"/);
  assert.match(picture, /aria-label="A gate"/);
  assert.doesNotMatch(picture, /aria-hidden/);
});
