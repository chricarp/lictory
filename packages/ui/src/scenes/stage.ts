// The isometric (2:1) stage the sites' illustrations are drawn on. x runs to
// the lower right, y to the lower left, z up; one unit is `k` pixels. Every
// method returns SVG markup, so a scene is text: rendered on the server, with
// no client code. Shared gradients are defined once and have stable ids.
//
// The state illustrations of the application (../illustrations) use the same
// projection, but are Lottie line drawings.

/** Fills of the three faces of a solid that a viewer sees. */
export type Material = { top: string; left: string; right: string };
export type Vec3 = readonly [x: number, y: number, z: number];
type Point = readonly [number, number];

const material = (name: string): Material => ({
  top: `var(--scene-${name}-top)`,
  left: `var(--scene-${name}-left)`,
  right: `var(--scene-${name}-right)`,
});

/** `paper` and `ink` follow the field the scene stands on (scenes.css). */
export const materials = {
  paper: material("paper"),
  ink: material("ink"),
  orange: { top: "#ff8a52", left: "#ea6a2f", right: "#c54e18" },
  yellow: { top: "#ffd873", left: "#fdc33f", right: "#e59a1d" },
  blue: { top: "#6f8bff", left: "#4a68ef", right: "#2f49c4" },
} satisfies Record<string, Material>;

/** A person: the body from light to shade, then the head. */
type Figure = { body: Point2; head: Point2 };
type Point2 = readonly [light: string, shade: string];

export const people = {
  blue: { body: ["#5876ff", "#2f49c4"], head: ["#f6cfae", "#c9936b"] },
  ink: {
    body: ["var(--scene-ink-top)", "var(--scene-ink-right)"],
    head: ["#c98d62", "#8c5733"],
  },
  paper: {
    body: ["var(--scene-paper-top)", "var(--scene-paper-right)"],
    head: ["#8a5a3c", "#5b3621"],
  },
  yellow: { body: ["#ffd45f", "#e59a1d"], head: ["#f0bf98", "#bf8258"] },
  green: { body: ["#38b878", "#157a47"], head: ["#a86f48", "#70432a"] },
} satisfies Record<string, Figure>;

const SCREEN = "#15130f";
const PASSED = "#1c9a5b";

const n = (value: number) => String(Math.round(value * 10) / 10);
const fine = (value: number) => String(Math.round(value * 100) / 100);

/** A cubic piece of a rounded corner, from angle a to b around a center. */
type Arc = readonly [Point, Point, Point, Point];

function arc([cx, cy]: Point, r: number, a: number, b: number): Arc {
  const h = (4 / 3) * Math.tan((b - a) / 4) * r;
  const p: Point = [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const q: Point = [cx + r * Math.cos(b), cy + r * Math.sin(b)];
  return [
    p,
    [p[0] - h * Math.sin(a), p[1] + h * Math.cos(a)],
    [q[0] + h * Math.sin(b), q[1] - h * Math.cos(b)],
    q,
  ];
}

/** The tick of a passed check, in units of its circle's radius. */
const TICK =
  '<path d="M-.42 .02L-.12 .32L.44-.3" fill="none" stroke="#fff" stroke-width=".22" stroke-linecap="round" stroke-linejoin="round"/>';

export class Stage {
  private readonly defs = new Map<string, string>();

  /** `id` prefixes every id of the scene: unique per scene on a page. */
  constructor(
    private readonly id: string,
    readonly k: number,
    private readonly ox = 0,
    private readonly oy = 0,
  ) {}

  /** The picture: shared definitions, then what was drawn. */
  svg(body: string) {
    return `<defs>${[...this.defs.values()].join("")}</defs>${body}`;
  }

  project([x, y, z]: Vec3): Point {
    return [
      this.ox + (x - y) * this.k,
      this.oy + ((x + y) * this.k) / 2 - z * this.k,
    ];
  }

  /** The screen offset of a displacement. */
  offset([x, y, z]: Vec3): Point {
    return [(x - y) * this.k, ((x + y) * this.k) / 2 - z * this.k];
  }

  /** Defines something once, however often it is used, and returns its id. */
  private define(kind: string, draw: (id: string) => string, key: string) {
    const known = [...this.defs.keys()].indexOf(`${kind}:${key}`);
    const id = `${this.id}-${known < 0 ? this.defs.size : known}`;
    if (known < 0) this.defs.set(`${kind}:${key}`, draw(id));
    return id;
  }

  private path(points: readonly Point[], close = true) {
    return `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}${close ? "Z" : ""}`;
  }

  /** The 45° pieces of a rounded rectangle, clockwise from the back corner. */
  private outline(x: number, y: number, w: number, d: number, radius: number) {
    const r = Math.max(0.01, Math.min(radius, w / 2, d / 2));
    const q = Math.PI / 4;
    const corners: readonly (readonly [Point, number])[] = [
      [[x + r, y + r], 4 * q],
      [[x + w - r, y + r], 6 * q],
      [[x + w - r, y + d - r], 0],
      [[x + r, y + d - r], 2 * q],
    ];
    return corners.flatMap(([center, start]) => [
      arc(center, r, start, start + q),
      arc(center, r, start + q, start + 2 * q),
    ]);
  }

  private curve(arcs: readonly Arc[], z: number, move = "M", back = false) {
    const at = ([x, y]: Point) => this.project([x, y, z]).map(n).join(" ");
    const pieces = back
      ? [...arcs].reverse().map(([a, b, c, d]): Arc => [d, c, b, a])
      : arcs;
    return pieces
      .map(
        ([a, b, c, d], index) =>
          `${index === 0 ? move : "L"}${at(a)}C${at(b)} ${at(c)} ${at(d)}`,
      )
      .join("");
  }

  /** A rounded block standing on height z. */
  box(
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    h: number,
    fill: Material,
    radius = 0.5,
  ) {
    const arcs = this.outline(x, y, w, d, radius);
    // From the rightmost to the leftmost point, along the viewer's side.
    const front = arcs.slice(3, 7);
    const side = `${this.curve(front, z + h)}${this.curve(front, z, "L", true)}Z`;
    // The two walls meet in a short blend, as a rounded edge catches light.
    const r = Math.min(radius, w / 2, d / 2);
    const turn = 2 * r * (1 - Math.SQRT1_2);
    const span = w + d - 2 * turn;
    const edge = (w - turn) / span;
    const blend = (r * 0.72) / span;
    const stops = [edge - blend, edge + blend].map(
      (stop) => `${n(Math.max(0, Math.min(1, stop)) * 100)}%`,
    );
    const paint = this.define(
      "side",
      (id) =>
        `<linearGradient id="${id}"><stop offset="${stops[0]}" stop-color="${fill.left}"/><stop offset="${stops[1]}" stop-color="${fill.right}"/></linearGradient>`,
      `${stops.join()},${fill.left},${fill.right}`,
    );
    return `<path d="${side}" fill="url(#${paint})"/><path d="${this.curve(arcs, z + h)}Z" fill="${fill.top}"/>`;
  }

  /** What a block of height h throws on the ground at z, to the right. */
  shadow(
    x: number,
    y: number,
    w: number,
    d: number,
    h: number,
    strength = 1,
    z = 0,
  ) {
    const reach = h * 0.75;
    const points: Point[] = [
      [x, y],
      [x + w + reach, y - reach * 0.12],
      [x + w + reach, y + d - reach * 0.12],
      [x + w, y + d],
      [x, y + d],
    ];
    return `<path d="${this.path(points.map(([a, b]) => this.project([a, b, z])))}" fill="var(--scene-shadow)" opacity="calc(var(--scene-shade)*${fine(strength)})"/>`;
  }

  private face(matrix: string, [x, y, z]: Vec3, content: string) {
    const [a, b] = this.project([x, y, z]);
    return `<g transform="matrix(${matrix} ${n(a)} ${n(b)})">${content}</g>`;
  }
  /** Draws on a horizontal face: u along x, v along y, in units. */
  onTop(x: number, y: number, z: number, content: string) {
    const { k } = this;
    return this.face(`${k} ${k / 2} ${-k} ${k / 2}`, [x, y, z], content);
  }
  /** Draws on the wall facing the lower left: u along x, v down. */
  onLeft(x: number, y: number, z: number, content: string) {
    const { k } = this;
    return this.face(`${k} ${k / 2} 0 ${k}`, [x, y, z], content);
  }
  /** Draws on the wall facing the lower right: u against y, v down. */
  onRight(x: number, y: number, z: number, content: string) {
    const { k } = this;
    return this.face(`${k} ${-k / 2} 0 ${k}`, [x, y, z], content);
  }

  /** A line on the ground through world points. */
  wire(points: readonly Vec3[], look: "solid" | "dotted" = "solid") {
    const d = this.path(
      points.map((point) => this.project(point)),
      false,
    );
    return `<path d="${d}" fill="none" stroke="var(--scene-${look === "solid" ? "wire" : "muted"})" stroke-width="${n(this.k * 0.2)}" ${look === "solid" ? "" : `stroke-dasharray="${n(this.k * 0.05)} ${n(this.k * 0.62)}" `}stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  /**
   * The part of the picture where things that come out of an opening may
   * show: the opening, swept along the way they move.
   */
  emerging(opening: readonly Vec3[], along: Vec3, content: string) {
    const points = opening.map((point) => this.project(point));
    const [dx, dy] = this.offset(along);
    const d = this.path(
      hull([...points, ...points.map(([x, y]): Point => [x + dx, y + dy])]),
    );
    const id = this.define(
      "clip",
      (name) => `<clipPath id="${name}"><path d="${d}"/></clipPath>`,
      d,
    );
    return `<g clip-path="url(#${id})">${content}</g>`;
  }

  /** Something that advances one step along the line, then waits. */
  moving(by: Vec3, content: string, delay = 0) {
    const [dx, dy] = this.offset(by);
    return `<g class="scene-step" style="--dx:${n(dx)}px;--dy:${n(dy)}px${delay ? `;--delay:${fine(delay)}s` : ""}">${content}</g>`;
  }

  // -------------------------------------------------------------------------
  // The vocabulary: people are round, agents are square, work moves on a line,
  // and a black gate is a person's decision.

  person(x: number, y: number, z: number, figure: Figure, size = 1) {
    const [a, b] = this.project([x, y, z]);
    const k = this.k * size;
    const [light, shade] = figure.body;
    const [face, dark] = figure.head;
    const body = this.define(
      "body",
      (id) =>
        `<linearGradient id="${id}"><stop offset=".15" stop-color="${light}"/><stop offset=".95" stop-color="${shade}"/></linearGradient>`,
      light + shade,
    );
    const head = this.define(
      "head",
      (id) =>
        `<radialGradient id="${id}" cx=".36" cy=".3" r=".8"><stop offset=".3" stop-color="${face}"/><stop offset="1" stop-color="${dark}"/></radialGradient>`,
      face + dark,
    );
    const top = 0.95 * k;
    const foot = 1.25 * k;
    const height = 3.1 * k;
    return `<g transform="translate(${n(a)} ${n(b)})"><ellipse cx="${n(1.5 * k)}" cy="${n(0.12 * k)}" rx="${n(2.3 * k)}" ry="${n(0.62 * k)}" fill="var(--scene-shadow)" opacity="var(--scene-shade)"/><path d="M${n(-foot)} 0C${n(-foot)} ${n(-height * 0.45)} ${n(-top)} ${n(-height * 0.6)} ${n(-top)} ${n(-height + top)}A${n(top)} ${n(top)} 0 0 1 ${n(top)} ${n(-height + top)}C${n(top)} ${n(-height * 0.6)} ${n(foot)} ${n(-height * 0.45)} ${n(foot)} 0A${n(foot)} ${n(foot / 2)} 0 0 1 ${n(-foot)} 0Z" fill="url(#${body})"/><circle cy="${n(-height - 0.42 * k)}" r="${n(1.02 * k)}" fill="url(#${head})"/></g>`;
  }

  /** The dark face of an agent, with its two eyes. */
  private eyes(w: number, h: number, delay = 0) {
    const eye = (cx: number) =>
      `<rect class="scene-eye" x="${fine(cx - 0.22)}" y="${fine(h / 2 - 0.48)}" width=".44" height=".96" rx=".22" fill="#fff"${delay ? ` style="--delay:${fine(delay)}s"` : ""}/>`;
    return `<rect width="${fine(w)}" height="${fine(h)}" rx=".55" fill="${SCREEN}"/>${eye(w * 0.33)}${eye(w * 0.67)}`;
  }

  /** An agent, standing on its back corner (x, y). */
  agent(
    x: number,
    y: number,
    z: number,
    fill: Material,
    {
      size = 5.6,
      height = 5.2,
      cap = materials.ink,
      port = false,
      shadow = 1,
      delay = 0,
    }: {
      size?: number;
      height?: number;
      cap?: Material;
      /** A doorway in its left wall, where work goes in or comes out. */
      port?: boolean;
      shadow?: number;
      delay?: number;
    } = {},
  ) {
    const inset = size * 0.143;
    const button = size * 0.43;
    const middle = (size - button) / 2;
    return [
      shadow ? this.shadow(x, y, size, size, height * 0.8, shadow, z) : "",
      this.box(x, y, z, size, size, height, fill, size * 0.16),
      port
        ? this.onLeft(
            x + size / 2 - 1.75,
            y + size,
            z + 3.75,
            this.doorway(3.5, 2.95),
          )
        : "",
      this.onRight(
        x + size,
        y + size - inset,
        z + height - 0.9,
        this.eyes(size - 2 * inset, height * 0.56, delay),
      ),
      this.box(
        x + middle,
        y + middle,
        z + height,
        button,
        button,
        0.5,
        cap,
        button * 0.17,
      ),
    ].join("");
  }

  /** An opening that work moves through. */
  doorway(w: number, h: number) {
    return `<path d="M0 ${fine(h)}V.6Q0 0 .6 0H${fine(w - 0.6)}Q${fine(w)} 0 ${fine(w)} .6V${fine(h)}Z" fill="${SCREEN}"/>`;
  }

  /** A passed check; `lying` on a horizontal face, or upright on a wall. */
  passed(
    x: number,
    y: number,
    r: number,
    { lying = true, className = "" } = {},
  ) {
    return `<g${className ? ` class="${className}"` : ""} transform="translate(${fine(x)} ${fine(y)})${lying ? " rotate(-45)" : ""} scale(${fine(r)})"><circle r="1" fill="${PASSED}"/>${TICK}</g>`;
  }

  /** A written plan, centered on (x, y); approved, it carries a tick. */
  sheet(x: number, y: number, z: number, approved: string | boolean = false) {
    const line = approved ? 1.5 : 2.5;
    return `${this.box(x - 1.5, y - 1.15, z, 3, 2.3, 0.28, materials.paper, 0.3)}${this.onTop(
      x - 1.5,
      y - 1.15,
      z + 0.28,
      `<path d="M.4 .55H1.5M.4 1.1H${line}M.4 1.65H${approved ? 1.3 : 2}" stroke="${SCREEN}" stroke-width=".17" opacity=".75"/>${
        approved
          ? this.passed(2.2, 1.15, 0.62, {
              className: approved === true ? "" : approved,
            })
          : ""
      }`,
    )}`;
  }

  /** A finished change, packed; accepted, it carries a tick. */
  parcel(x: number, y: number, z: number, accepted: string | boolean = false) {
    const half = 1.15;
    return `${this.box(x - half, y - half, z, 2 * half, 2 * half, 2, materials.paper, 0.35)}${this.onTop(
      x - half,
      y - half,
      z + 2,
      `<rect y="${half - 0.26}" width="${2 * half}" height=".52" fill="#ea6a2f"/>${
        accepted
          ? this.passed(half, half, 0.78, {
              className: accepted === true ? "" : accepted,
            })
          : ""
      }`,
    )}${this.onRight(x + half, y + half, z + 2, `<rect x="${half - 0.26}" width=".52" height=".7" fill="#c54e18"/>`)}`;
  }

  /** Height of a belt's surface, where things stand. */
  static readonly BELT = 0.92;

  /** A conveyor along x or y; its slats advance by `step` with the work. */
  belt(
    x: number,
    y: number,
    w: number,
    d: number,
    axis: "x" | "y",
    step = 0,
    delay = 0,
  ) {
    const along = axis === "x" ? w : d;
    const across = axis === "x" ? d : w;
    const middle = across / 2;
    const line =
      axis === "x" ? `M0 ${middle}H${along}` : `M${middle} 0V${along}`;
    const width = fine(across - 0.84);
    return `${this.shadow(x, y, w, d, 1.1, 1.15)}${this.box(x, y, 0, w, d, 0.9, materials.paper, 0.15)}${this.onTop(
      x,
      y,
      0.9,
      `<path d="${line}" stroke="#1c1916" stroke-width="${width}"/><path${step ? ` class="scene-slats" style="--step:${-step}${delay ? `;--delay:${fine(delay)}s` : ""}"` : ""} d="${line}" stroke="#4b443d" stroke-width="${width}" stroke-dasharray=".12 .88"/>`,
    )}`;
  }

  /** A round chimney with its smoke, standing on height z. */
  chimney(x: number, y: number, z: number, height: number) {
    const [a, b] = this.project([x, y, z + height]);
    const u = (value: number) => n(value * this.k);
    const r = 1.05;
    const wall = this.define(
      "column",
      (id) =>
        `<linearGradient id="${id}"><stop offset=".1" stop-color="var(--scene-paper-left)"/><stop offset=".9" stop-color="var(--scene-paper-right)"/></linearGradient>`,
      "paper",
    );
    const ring = (from: number, to: number) =>
      `M${u(-r)} ${u(from)}V${u(to)}A${u(r)} ${u(r / 2)} 0 0 0 ${u(r)} ${u(to)}V${u(from)}A${u(r)} ${u(r / 2)} 0 0 1 ${u(-r)} ${u(from)}Z`;
    const puff = (cx: number, cy: number, size: number, opacity: number) =>
      `<circle cx="${u(cx)}" cy="${u(cy)}" r="${u(size)}" fill="#fff" opacity="${opacity}"/>`;
    return `<g transform="translate(${n(a)} ${n(b)})">${puff(0.3, -0.85, 0.42, 0.95)}${puff(0.95, -1.8, 0.64, 0.7)}${puff(1.85, -2.8, 0.88, 0.4)}<path d="${ring(0, height)}" fill="url(#${wall})"/><path d="${ring(0.7, 1.5)}" fill="${SCREEN}"/><ellipse rx="${u(r)}" ry="${u(r / 2)}" fill="var(--scene-paper-top)"/><ellipse rx="${u(r * 0.68)}" ry="${u(r * 0.34)}" fill="${SCREEN}"/></g>`;
  }

  /**
   * A gate across a belt that runs along x, centered on y: where a person
   * decides. Work passes between the two halves, so draw "back", then the
   * work, then "front".
   */
  gate(x: number, y: number, half: "back" | "front") {
    const post = (at: number) =>
      this.box(x - 0.55, at, 0, 1.1, 1.1, 6.2, materials.ink, 0.25);
    if (half === "back")
      return this.shadow(x - 0.5, y - 3.6, 1.1, 1.1, 6) + post(y - 3.6);
    const bolt = (cx: number) =>
      `<circle cx="${cx}" cy=".95" r=".28" fill="var(--scene-bolt)"/>`;
    return `${post(y + 2.5)}${this.box(x - 0.7, y - 3.75, 6, 1.4, 7.5, 1.9, materials.ink, 0.3)}${this.onRight(
      x + 0.7,
      y + 3.75,
      7.9,
      `${this.passed(3.75, 0.95, 0.68, { lying: false })}${bolt(1.5)}${bolt(6)}`,
    )}`;
  }

  /** A plate things stand on; its surface is the ground (z = 0). */
  plate(
    x: number,
    y: number,
    w: number,
    d: number,
    fill: Material = materials.paper,
    thickness = 1,
  ) {
    return (
      this.shadow(x, y, w, d, 2, 0.8, -thickness) +
      this.box(x, y, -thickness, w, d, thickness, fill, 1.6)
    );
  }

  /** Written lines on a horizontal face, in the color of quiet text. */
  lines(rows: readonly (readonly [u: number, v: number, w: number])[]) {
    return `<path d="${rows.map(([u, v, w]) => `M${u} ${v}h${w}`).join("")}" fill="none" stroke="var(--scene-text)" stroke-width=".42" stroke-linecap="round"/>`;
  }
}

/** The convex outline around points. */
function hull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: Point, a: Point, b: Point) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (ordered: readonly Point[]) => {
    const kept: Point[] = [];
    for (const point of ordered) {
      while (kept.length > 1 && turn(kept.at(-2)!, kept.at(-1)!, point) <= 0)
        kept.pop();
      kept.push(point);
    }
    kept.pop();
    return kept;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}
