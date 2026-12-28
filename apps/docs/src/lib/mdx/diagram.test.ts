import { describe, expect, test } from "bun:test";

import { drawDiagram } from "@lictory/docs/lib/mdx/diagram";

const draw = (source: string) =>
  drawDiagram(source, { id: "diagram-1", label: "How a change is merged" });

describe("drawDiagram", () => {
  test("draws a named picture that loads nothing and says what its arrows say", () => {
    const { svg, width } = draw(
      "flowchart LR\n  A(Your team) --> B[Agent]\n  B -->|checks pass| C{{You merge}}",
    );
    expect(width).toBeGreaterThan(300);
    expect(svg).toContain('role="img" aria-label="How a change is merged"');
    expect(svg).toContain(
      ">Your team to Agent; Agent to You merge (checks pass)</desc>",
    );
    expect(svg).not.toMatch(
      /https?:\/\/(?!www\.w3\.org)|<script|<style|@import/,
    );
  });

  test("turns a sideways flowchart downwards where it would not fit", () => {
    const chain = (steps: number) =>
      draw(
        `flowchart LR\n${Array.from({ length: steps }, (_, step) => `  S${step}[A step of it] --> S${step + 1}[A step of it]`).join("\n")}`,
      );
    expect(chain(1).narrow).toBeUndefined();
    const { width, narrow } = chain(3);
    expect(narrow!.width).toBeLessThan(width);
    expect(narrow!.svg).toContain("url(#diagram-1-narrow-arrowhead)");
    // Wider than a page's column: downwards everywhere.
    expect(chain(8).width).toBeLessThan(380);
    expect(chain(8).narrow).toBeUndefined();
  });

  test("keeps the arrowheads of several diagrams apart", () => {
    const { svg } = draw("flowchart LR\n  A --> B");
    expect(svg).toContain('id="diagram-1-arrowhead"');
    expect(svg).toContain("url(#diagram-1-arrowhead)");
  });

  test("reads sequence, state, entity and class diagrams", () => {
    for (const source of [
      "sequenceDiagram\n  participant Person\n  Person->>Agent: Start\n  Agent-->>Person: Pull request",
      "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Review: ask",
      "erDiagram\n  SPACE ||--o{ PAGE : has",
      "classDiagram\n  Agent --> Machine : runs on",
    ])
      expect(draw(source).svg).toContain("</svg>");
  });

  // The renderer itself drops these lines and draws the rest.
  test("rejects a line it cannot read instead of leaving a step out", () => {
    for (const [source, line] of [
      ["flowchart LR\n  A --> B\n  B[Open --> C", "line 3"],
      ["flowchart LR\n  A --> B\n  what is this", "line 3"],
      ["flowchart LR\n  A --> B\n  B -->", "line 3"],
      ["sequenceDiagram\n  A->>B: Hi\n  nonsense", "line 3"],
      ["not a diagram", "header"],
    ] as const)
      expect(() => draw(source)).toThrow(line);
  });
});
