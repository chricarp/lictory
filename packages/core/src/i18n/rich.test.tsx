import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rich } from "@lictory/core/i18n/rich";
import { activate, english } from "@lictory/core/i18n/text";

afterEach(() => activate(english));

const link = (text: ReactNode) => <a href="/guide">{text}</a>;
const b = (text: ReactNode) => <b>{text}</b>;
const html = (node: ReactNode) => renderToStaticMarkup(node);

void test("tags wrap their text and values fill in elements", () => {
  assert.equal(
    html(
      rich("Read <link>the {name} guide</link>, <b>now</b>.", {
        link,
        b,
        name: <i>setup</i>,
      }),
    ),
    'Read <a href="/guide">the <i>setup</i> guide</a>, <b>now</b>.',
  );
});

void test("a translation moves the tags and chooses the plural form", () => {
  activate({
    locale: "it",
    catalog: {
      "{count} pages in <link>the guide</link>": {
        one: "<link>Nella guida</link>, {count} pagina",
        other: "<link>Nella guida</link>, {count} pagine",
      },
    },
  });
  const pages = (count: number) =>
    html(
      rich(
        {
          one: "{count} page in <link>the guide</link>",
          other: "{count} pages in <link>the guide</link>",
        },
        { count, link },
      ),
    );
  assert.equal(pages(1), '<a href="/guide">Nella guida</a>, 1 pagina');
  assert.equal(pages(2), '<a href="/guide">Nella guida</a>, 2 pagine');
});

void test("a tag or value nobody gave stays as text", () => {
  assert.equal(
    html(rich("Type <name> or {name}", {})),
    "Type &lt;name&gt; or {name}",
  );
});
