import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReactElement } from "react";

import { configureAnalytics } from "@lictory/core/lib/analytics/client";
import { trackCtaClicks } from "@lictory/marketing/behaviors/cta";
import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import { repositoryUrl } from "@lictory/marketing/lib/get-started";

const global = globalThis as { window?: unknown };

afterEach(() => {
  delete global.window;
  configureAnalytics(null);
});

void test("a click on a tracked link reports the CTA without preventing navigation", () => {
  configureAnalytics({
    projectToken: "phc_test",
    host: "https://eu.i.posthog.com",
    consent: "cookieless",
  });
  const captured: [string, Record<string, unknown>][] = [];
  global.window = {
    posthog: {
      __loaded: true,
      capture: (event: string, properties: Record<string, unknown>) =>
        captured.push([event, properties]),
    },
  };
  const link = TrackedLink({
    href: repositoryUrl,
    tracking: { cta: "github", placement: "open_source", page: "home" },
    children: "View on GitHub",
  }) as ReactElement<Record<string, unknown>>;
  // The destination is untouched; the link carries what it reports.
  assert.equal(link.props.href, repositoryUrl);

  // The rendered link, and its icon or text inside it.
  const anchor = {
    closest: (selector: string) => (selector === "a[data-cta]" ? anchor : null),
    getAttribute: (name: string) => {
      const value = link.props[name];
      return typeof value === "string" ? value : null;
    },
  };
  const inside = { closest: (selector: string) => anchor.closest(selector) };
  const outside = { closest: () => null };
  let listener: ((event: unknown) => void) | undefined;
  const stop = trackCtaClicks({
    addEventListener: (_type: string, handler: (event: unknown) => void) =>
      (listener = handler),
    removeEventListener: () => (listener = undefined),
  } as unknown as Document);

  let prevented = false;
  const click = (target: unknown) =>
    listener!({ target, preventDefault: () => (prevented = true) });
  click(inside);
  click(outside);
  stop();

  assert.equal(listener, undefined);
  assert.equal(prevented, false);
  assert.deepEqual(
    captured.map(([event, { cta, placement, page_type, href }]) => ({
      event,
      cta,
      placement,
      page_type,
      href,
    })),
    [
      {
        event: "cta_clicked",
        cta: "github",
        placement: "open_source",
        page_type: "home",
        href: repositoryUrl,
      },
    ],
  );
});
