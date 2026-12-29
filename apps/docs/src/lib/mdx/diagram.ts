import { parseMermaid, renderMermaidSVG } from "beautiful-mermaid";

// Mermaid fences as themed SVG, drawn while the site builds: no browser
// JavaScript, no web font request, and colors from the page's own tokens
// (`.docs-diagram` in styles.css), so one drawing serves light and dark.

export type Diagram = {
  svg: string;
  /** Natural width in pixels: how far the drawing may shrink and stay legible. */
  width: number;
};

/** Pixels a page's column and a phone have for a drawing. */
const COLUMN = 700;
const PHONE = 318;

/** Structure rather than content: removing one of these breaks the others. */
const structural =
  /^(subgraph\b|end\b|direction\b|%%|[{}]|$|(participant|actor) \w+( as \S.*)?$)/;

const render = (source: string, tight = false) =>
  renderMermaidSVG(source, {
    bg: "",
    fg: "",
    transparent: true,
    padding: 2,
    nodeSpacing: tight ? 14 : 28,
    layerSpacing: tight ? 30 : 44,
  });

/** What joins two steps, once labels are out of the way: an arrow or `&`. */
const link = /\s*(?:&|<?(?:-{2,}|={2,}|-\.+-|~{3})[>ox]?)\s*/;
const step = /^\w+(?:-\w+)*$/;
const styling = /^(classDef|class|style|linkStyle|click)\b/;

function assertFlowchartLine(line: string) {
  if (styling.test(line)) return;
  const bare = line
    .replace(/"[^"]*"/g, "")
    .replace(/\|[^|]*\|/g, "")
    .replace(/(--|==|-\.)\s+[^\s|>-][^|>]*?\s*(-->|---|==>|\.->)/g, "-->")
    .replace(/\{\{[^{}]*\}\}|\(\([^()]*\)\)|\[\([^()]*\)\]/g, "")
    .replace(/\[[^[\]]*\]|\([^()]*\)|\{[^{}]*\}/g, "");
  if (/[[\](){}]/.test(bare)) throw new Error("a bracket is not closed");
  const steps = bare.trim().replace(/;$/, "").split(link);
  if (!steps.every((name) => step.test(name)))
    throw new Error("not a step or a link");
}

/**
 * The renderer skips what it cannot read, and the diagram would lose a step
 * without anyone noticing. Every line has to be well formed and to change the
 * drawing.
 */
function assertEveryLineIsDrawn(source: string) {
  const lines = source.split("\n");
  const flowchart = /^\s*(graph|flowchart)\b/.test(source);
  // Laying out a flowchart takes most of the time; reading it is enough here.
  const read =
    flowchart || /^\s*stateDiagram/.test(source)
      ? (text: string) => {
          const { nodes, ...graph } = parseMermaid(text);
          return JSON.stringify([[...nodes], graph]);
        }
      : render;
  const whole = read(source);
  for (const [index, line] of lines.entries()) {
    const statement = line.trim();
    if (index === 0 || structural.test(statement)) continue;
    try {
      if (flowchart) assertFlowchartLine(statement);
      let without: string | undefined;
      try {
        without = read(lines.filter((_, other) => other !== index).join("\n"));
      } catch {
        // Without this line nothing is left to draw: the line counts.
      }
      if (without === whole)
        throw new Error("it cannot be read, or repeats another line");
    } catch (error) {
      throw new Error(
        `line ${index + 1} "${statement}": ${(error as Error).message}`,
      );
    }
  }
}

const decode = (value: string) =>
  value
    // Markup in a label, such as a line break, is not part of its words.
    .replace(/&lt;\/?\w+&gt;/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const escape = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** What the arrows say, in words: "Draft to Review (ask); Review to Done". */
function describe(svg: string) {
  const labels = new Map(
    [
      ...svg.matchAll(
        /<g class="(?:node|actor|entity|class-node)" data-id="([^"]*)" data-label="([^"]+)"/g,
      ),
    ].map(([, id, label]) => [id!, decode(label!)]),
  );
  const name = (id: string) =>
    id === "_start"
      ? "Start"
      : id === "_end"
        ? "End"
        : (labels.get(id) ?? decode(id)).trim();
  return [
    ...svg.matchAll(
      /<(?:polyline(?: class="[^"]*")?|g class="message") data-(?:from|entity1)="([^"]*)" data-(?:to|entity2)="([^"]*)"([^>]*)>/g,
    ),
  ]
    .map(([, from, to, rest]) => {
      const label = /data-label="([^"]*)"/.exec(rest!)?.[1];
      return `${name(from!)} to ${name(to!)}${label ? ` (${decode(label)})` : ""}`;
    })
    .join("; ");
}

const round = (value: number) => String(Math.round(value * 10) / 10);

/** A polyline with its corners rounded. */
function roundedPath(points: string) {
  const corners = points
    .trim()
    .split(/\s+/)
    .map((point) => point.split(",").map(Number) as [number, number]);
  let path = `M${corners[0]!.map(round).join(" ")}`;
  for (let index = 1; index < corners.length - 1; index += 1) {
    const [before, corner, after] = corners.slice(index - 1, index + 2) as [
      [number, number],
      [number, number],
      [number, number],
    ];
    const toward = (other: [number, number]) => {
      const length = Math.hypot(other[0] - corner[0], other[1] - corner[1]);
      const share = length ? Math.min(8, length / 2) / length : 0;
      return [
        corner[0] + (other[0] - corner[0]) * share,
        corner[1] + (other[1] - corner[1]) * share,
      ]
        .map(round)
        .join(" ");
    };
    path += `L${toward(before)}Q${corner.map(round).join(" ")} ${toward(after)}`;
  }
  return `${path}L${corners.at(-1)!.map(round).join(" ")}`;
}

/**
 * The part of the canvas that is drawn on: the layout leaves room for edges
 * it then does not need, mostly below a row of steps. Letters are about 0.6
 * of their size wide.
 */
function bounds(drawing: string, width: number, height: number) {
  const xs: number[] = [];
  const ys: number[] = [];
  // Styles and definitions draw nothing: skip what is between their tags.
  const shapes = drawing
    .split(/<\/?(?:style|defs)>/)
    .filter((_, index) => index % 2 === 0)
    .join("");
  for (const [, tag, list, content] of shapes.matchAll(
    /<(\w+)((?: [\w-]+="[^"]*")*)[^>]*>([^<]*)/g,
  )) {
    if (tag === "svg") continue;
    const values = new Map(
      [...list!.matchAll(/ ([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [
        name!,
        value!,
      ]),
    );
    const at = (name: string) => Number(values.get(name) ?? 0);
    if (tag === "text") {
      const size = at("font-size");
      const length = decode(content!).length * size * 0.6;
      const start =
        values.get("text-anchor") === "middle" ? at("x") - length / 2 : at("x");
      xs.push(start, start + length);
      ys.push(at("y") - size, at("y") + size);
    } else if (values.has("points")) {
      for (const point of values.get("points")!.trim().split(/\s+/)) {
        const [x, y] = point.split(",").map(Number);
        xs.push(x!);
        ys.push(y!);
      }
    } else if (values.has("cx")) {
      const [rx, ry] = [at("rx") || at("r"), at("ry") || at("r")];
      xs.push(at("cx") - rx, at("cx") + rx);
      ys.push(at("cy") - ry, at("cy") + ry);
    } else if (values.has("x1")) {
      xs.push(at("x1"), at("x2"));
      ys.push(at("y1"), at("y2"));
    } else if (values.has("width")) {
      xs.push(at("x"), at("x") + at("width"));
      ys.push(at("y"), at("y") + at("height"));
    }
  }
  const left = Math.max(0, Math.min(...xs) - 2);
  const top = Math.max(0, Math.min(...ys) - 2);
  return {
    left,
    top,
    width: Math.min(width, Math.max(...xs) + 2) - left,
    height: Math.min(height, Math.max(...ys) + 2) - top,
  };
}

/** People and their decisions are round, agents and machines square. */
function shapeNodes(svg: string) {
  return svg.replace(
    /<g class="node"([^>]*?) data-shape="([^"]*)">([\s\S]*?)<\/g>/g,
    (_, attributes: string, shape: string, content: string) => {
      const drawn =
        shape === "rounded"
          ? content.replace(
              /(height="([\d.]+)") rx="6" ry="6"/,
              (__, height: string, value: string) =>
                `${height} rx="${Number(value) / 2}"`,
            )
          : shape === "rectangle"
            ? content.replace('rx="0" ry="0"', 'rx="8"')
            : shape === "hexagon"
              ? content.replace(/<polygon points="([^"]*)"/, pill)
              : content;
      return `<g class="node node-${shape}"${attributes}>${drawn}</g>`;
    },
  );
}

/** The hexagon a decision is written as, drawn with round ends. */
function pill(_: string, points: string) {
  const corners = points
    .split(" ")
    .map((point) => point.split(",").map(Number));
  const xs = corners.map(([x]) => x!);
  const ys = corners.map(([, y]) => y!);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const height = Math.max(...ys) - y;
  return `<rect x="${x}" y="${y}" width="${Math.max(...xs) - x}" height="${height}" rx="${height / 2}"`;
}

/** Arrowheads keep their size whatever the line's, and stop short of a step. */
const arrowheads = (svg: string) =>
  svg
    .replace(
      /markerWidth="8" markerHeight="5"/g,
      'viewBox="0 0 8 5" preserveAspectRatio="none" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8"',
    )
    .replace(/refX="[78]"/g, 'refX="10"')
    .replace(/refX="1"/g, 'refX="-2"');

/**
 * Draws one Mermaid fence. Throws when the source cannot be drawn in full.
 * A flowchart that does not fit a phone gets a second, tighter drawing for it
 * (`narrow`), in whichever direction is narrower. One that runs sideways past
 * the column is drawn downwards everywhere.
 */
export function drawDiagram(
  source: string,
  { id, label }: { id: string; label: string },
): Diagram & { narrow?: Diagram } {
  const text = source.trim();
  assertEveryLineIsDrawn(text);
  const drawing = draw(text, { id, label });
  const direction = /^((?:graph|flowchart)\s+)(LR|RL|TD|TB|BT)\b/;
  const sideways = (direction.exec(text)?.[2] ?? "").includes("R");
  const turned = (to: "TD" | "LR", tight: boolean) =>
    draw(text.replace(direction, `$1${to}`), {
      id: tight ? `${id}-narrow` : id,
      label,
      tight,
    });
  const down =
    sideways && drawing.width > COLUMN ? turned("TD", false) : drawing;
  const wide = down.width < drawing.width ? down : drawing;
  if (wide.width <= PHONE || !direction.test(text)) return wide;
  const narrow = [turned("TD", true), turned("LR", true)].sort(
    (one, other) => one.width - other.width,
  )[0]!;
  return narrow.width < wide.width ? { ...wide, narrow } : wide;
}

/** `id` keeps the arrowheads of several drawings on one page apart. */
function draw(
  source: string,
  { id, label, tight }: { id: string; label: string; tight?: boolean },
): Diagram {
  const drawing = render(source, tight);
  const size = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(drawing);
  if (!size || !/<(?:g|line|rect|polyline)\b/.test(drawing))
    throw new Error("nothing to draw");
  const { left, top, width, height } = bounds(
    drawing,
    Number(size[1]),
    Number(size[2]),
  );
  const description = describe(drawing);
  const body = arrowheads(
    shapeNodes(
      drawing
        .slice(drawing.indexOf(">") + 1, drawing.lastIndexOf("</svg>"))
        // The renderer's style block loads its font from Google and repeats the
        // colors on every diagram; styles.css has both.
        .replace(/<style>[\s\S]*?<\/style>/g, ""),
    ),
  )
    .replace(
      /<polyline (class="edge"[^>]*?) points="([^"]*)"/g,
      (_, attributes: string, points: string) =>
        `<path ${attributes} d="${roundedPath(points)}"`,
    )
    .replace(/ data-[\w-]+="[^"]*"/g, "")
    .replace(/\bid="([\w-]+)"/g, `id="${id}-$1"`)
    .replace(/url\(#([\w-]+)\)/g, `url(#${id}-$1)`)
    .replace(/\d+\.\d{2,}/g, (value) => round(Number(value)))
    .replace(/>\s+</g, "><")
    .trim();
  return {
    width: Math.ceil(width),
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[left, top, width, height].map(round).join(" ")}" role="img" aria-label="${escape(label)}"` +
      (description
        ? ` aria-describedby="${id}-description"><desc id="${id}-description">${escape(description)}</desc>`
        : ">") +
      `${body}</svg>`,
  };
}
