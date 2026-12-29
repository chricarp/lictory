import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { drawDiagram } from "@lictory/docs/lib/mdx/diagram";

const draw = (source: string, id = "diagram-1") =>
  drawDiagram(source, { id, label: "How a change is merged" });

void describe("drawDiagram", () => {
  void test("draws a named picture that loads nothing and says what its arrows say", () => {
    const { svg, width } = draw(
      "flowchart LR\n  A(Your team) --> B[Agent]\n  B -->|checks pass| C{{You merge}}",
    );
    assert.ok(width > 300);
    assert.ok(svg.includes('role="img" aria-label="How a change is merged"'));
    assert.ok(
      svg.includes(
        ">Your team to Agent; Agent to You merge (checks pass)</desc>",
      ),
    );
    assert.doesNotMatch(
      svg,
      /https?:\/\/(?!www\.w3\.org)|<script|<style|@import/,
    );
  });

  void test("turns a sideways flowchart downwards where it would not fit", () => {
    const chain = (steps: number) =>
      draw(
        `flowchart LR\n${Array.from({ length: steps }, (_, step) => `  S${step}[A step of it] --> S${step + 1}[A step of it]`).join("\n")}`,
      );
    assert.equal(chain(1).narrow, undefined);
    const { width, narrow } = chain(3);
    assert.ok(narrow!.width < width);
    assert.ok(narrow!.svg.includes("url(#diagram-1-narrow-arrowhead)"));
    // Wider than a page's column: downwards everywhere.
    assert.ok(chain(8).width < 380);
    assert.equal(chain(8).narrow, undefined);
  });

  void test("turns a flowchart that fans out sideways where a phone is too narrow", () => {
    const { width, narrow } = draw(
      "flowchart TD\n  A[API and worker] --> D[Database]\n  B[Live editing] --> D\n  C[Migrations] --> D\n  E[Sync engine] --> D",
    );
    assert.ok(narrow!.width < width);
    assert.ok(narrow!.width <= 318);
  });

  void test("keeps the arrowheads of several diagrams apart", () => {
    const ids = ["diagram-1", "diagram-2"].map((id) => {
      const { svg } = draw("flowchart LR\n  A --> B", id);
      const own = [...svg.matchAll(/\bid="([^"]+)"/g)].map(([, name]) => name!);
      const used = [...svg.matchAll(/url\(#([^)]+)\)/g)];
      assert.ok(used.length > 0);
      for (const [, name] of used) assert.ok(own.includes(name!), name);
      return own;
    });
    assert.deepEqual(
      ids[0]!.filter((name) => ids[1]!.includes(name)),
      [],
    );
  });

  void test("reads sequence, state, entity and class diagrams", () => {
    for (const source of [
      "sequenceDiagram\n  participant Person\n  Person->>Agent: Start\n  Agent-->>Person: Pull request",
      "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Review: ask",
      "erDiagram\n  SPACE ||--o{ PAGE : has",
      "classDiagram\n  Agent --> Machine : runs on",
    ])
      assert.match(draw(source).svg, /<\/svg>$/);
  });

  // The renderer itself drops these lines and draws the rest.
  void test("rejects a line it cannot read instead of leaving a step out", () => {
    for (const [source, line] of [
      ["flowchart LR\n  A --> B\n  B[Open --> C", "line 3"],
      ["flowchart LR\n  A --> B\n  what is this", "line 3"],
      ["flowchart LR\n  A --> B\n  B -->", "line 3"],
      ["sequenceDiagram\n  A->>B: Hi\n  nonsense", "line 3"],
      ["not a diagram", "header"],
    ] as const)
      assert.throws(() => draw(source), new RegExp(line));
  });
});
