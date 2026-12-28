import { drawLine } from "@lictory/ui/scenes/line";
import { materials, people, Stage } from "@lictory/ui/scenes/stage";

type Drawing = {
  /** What the picture shows, for someone who cannot see it. */
  title: string;
  width: number;
  height: number;
  /** Pixels per unit, and where the world's origin stands. */
  k: number;
  origin: readonly [number, number];
  draw: (stage: Stage) => string;
};

const { paper, ink, orange, yellow, blue } = materials;
/** Small scenes share one frame, so a row of them lines up. */
const small = { width: 400, height: 280 };
const mark = `fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round"`;

/** Draws what stands on the ground from the back to the front. */
function sorted(items: readonly (readonly [depth: number, svg: string])[]) {
  return [...items]
    .sort((a, b) => a[0] - b[0])
    .map(([, svg]) => svg)
    .join("");
}

/** A round server cabinet of stacked units. */
function server(s: Stage, x: number, y: number, z = 0) {
  const unit = (level: number, fill: typeof paper) =>
    s.box(x, y, z + level * 2.8, 9, 9, 2.6, fill, 0.9) +
    s.onRight(
      x + 9,
      y + 8.2,
      z + level * 2.8 + 1.9,
      `<rect width="7.4" height="1.2" rx=".6" fill="#0b0a09"/>${["#3ad07f", "#ff8a52", "#ff8a52"].map((light, index) => `<circle cx="${1 + index * 1.2}" cy=".6" r=".28" fill="${light}"/>`).join("")}`,
    );
  return (
    s.shadow(x, y, 9, 9, 7, 1, z) +
    unit(0, ink) +
    unit(1, orange) +
    unit(2, ink)
  );
}

/** A dark tile with a sign on it: something outside that Lictory talks to. */
function service(s: Stage, x: number, y: number, sign: string, size = 6) {
  return (
    s.shadow(x, y, size, size, 1.6) +
    s.box(x, y, 0, size, size, 1.3, ink, size * 0.25) +
    s.onTop(
      x,
      y,
      1.3,
      `<g transform="translate(${size / 2} ${size / 2}) rotate(-45) scale(${size / 6})" ${mark} stroke-width=".42">${sign}</g>`,
    )
  );
}

const signs = {
  code: '<circle cx="-1" cy="-1.3" r=".45"/><circle cx="-1" cy="1.3" r=".45"/><circle cx="1.1" cy="-.7" r=".45"/><path d="M-1 -.85V.85M1.1 -.25C1.1 .6 -.6 .2 -1 .85"/>',
  model:
    '<path d="M0 -1.7C.2 -.4 .4 -.2 1.7 0C.4 .2 .2 .4 0 1.7C-.2 .4 -.4 .2 -1.7 0C-.4 -.2 -.2 -.4 0 -1.7Z" fill="#fff"/>',
  chat: '<path d="M-1.5 -1.2H1.5V.8H0L-.9 1.6V.8H-1.5Z"/>',
  tools:
    '<path d="M-.6 -1.5V-.7M.6 -1.5V-.7M-1.1 -.6H1.1V.2A1.1 1.1 0 0 1 -1.1 .2ZM0 1.3V1.8"/>',
};

/** An upright screen facing the lower right, standing on the ground. */
function screen(
  s: Stage,
  x: number,
  y: number,
  w: number,
  h: number,
  content: string,
) {
  return (
    s.shadow(x, y - w, 1.1, w, h * 0.8) +
    s.box(x, y - w, 0, 1.1, w, h, ink, 0.5) +
    s.onRight(
      x + 1.1,
      y - 0.7,
      h - 0.7,
      `<rect width="${w - 1.4}" height="${h - 1.7}" rx=".5" fill="#0f0e0d"/>${content}`,
    )
  );
}

export const drawings = {
  line: {
    title:
      "A production line: people approve a plan at the first gate, agents build it, checks run, and a person approves the merge at the last gate.",
    width: 1440,
    height: 530,
    k: 13.5,
    origin: [700, 316],
    draw: (s) => drawLine(s, "wide", { before: 140, after: 150 }),
  },
  "line-tall": {
    title:
      "A production line: people approve a plan at the first gate, agents build it, checks run, and a person approves the merge at the last gate.",
    width: 390,
    height: 475,
    k: 7.2,
    origin: [196, 262],
    draw: (s) => drawLine(s, "tall", { before: 120, after: 130 }),
  },

  plan: {
    title: "A board with cards in three columns; one card is being moved.",
    ...small,
    k: 9.06,
    origin: [197, 128],
    draw(s) {
      const columns = [
        [-10, 3],
        [-3.1, 2],
        [3.8, 1],
      ] as const;
      return [
        s.plate(-11.2, -8, 22.4, 17),
        ...columns.map(([x, count], column) => {
          const cards = Array.from({ length: count }, (_, index) => {
            const y = -5.8 + index * 4.3;
            const moving = column === 1 && index === 1;
            const z = moving ? 2.2 : 0;
            return [
              moving ? s.shadow(x + 0.6, y, 4.9, 3.5, 1.6) : "",
              s.box(x + 0.6, y, z, 4.9, 3.5, 0.5, moving ? orange : paper, 0.5),
              s.onTop(
                x + 0.6,
                y,
                z + 0.5,
                `<path d="M.8 1.05H3.8M.8 2H2.7" stroke="${moving ? "#fff" : "var(--scene-text)"}" stroke-width=".36" stroke-linecap="round"/>${column === 2 ? s.passed(3.9, 2.4, 0.62) : ""}`,
              ),
            ].join("");
          });
          return (
            s.onTop(
              x,
              -6.7,
              0,
              '<rect width="6.1" height="14.4" rx=".9" fill="var(--scene-recess)"/>',
            ) + cards.join("")
          );
        }),
      ].join("");
    },
  },

  build: {
    title:
      "An agent on a belt: an approved plan goes in, a finished change comes out.",
    ...small,
    k: 10.42,
    origin: [195, 154],
    draw(s) {
      const y = 0;
      const B = Stage.BELT;
      return [
        s.belt(-15.5, y - 1.9, 31, 3.8, "x"),
        s.sheet(-12.2, y, B, true),
        s.sheet(-7.3, y, B, true),
        s.agent(-4.2, y - 4.2, 0, yellow, {
          size: 8.4,
          height: 8,
          shadow: 1.1,
        }),
        s.parcel(8, y, B),
        s.parcel(12.8, y, B, true),
      ].join("");
    },
  },

  write: {
    title: "A person standing on a stack of written pages.",
    ...small,
    k: 11.96,
    origin: [187, 163],
    draw(s) {
      const sheet = (z: number, first: boolean) =>
        s.shadow(-6.5, -8, 13, 16, first ? 2.5 : 1.5, 0.8, z) +
        s.box(-6.5, -8, z, 13, 16, 0.5, paper, 1);
      return [
        sheet(0, true),
        sheet(2.2, false),
        sheet(4.4, false),
        s.onTop(
          -6.5,
          -8,
          4.9,
          `<rect x="1.6" y="1.7" width="6" height="1.1" rx=".5" fill="#15130f"/>${s.lines(
            [
              [1.8, 4.6, 9.2],
              [1.8, 6.2, 7.8],
              [1.8, 7.8, 8.8],
              [1.8, 12.6, 6.2],
              [1.8, 14, 7.6],
            ],
          )}<rect x="1.6" y="9.1" width="6.8" height="1.7" rx=".5" fill="#ea6a2f"/>`,
        ),
        s.person(3.4, -4.6, 4.9, people.blue, 0.85),
      ].join("");
    },
  },

  talk: {
    title: "A person and an agent talking in speech bubbles.",
    ...small,
    k: 10.63,
    origin: [227, 142],
    draw(s) {
      const say = (x: number, y: number, fill: typeof paper, text: string) =>
        s.shadow(x, y, 13, 4.8, 1.6) +
        s.box(x, y, 0, 13, 4.8, 1.1, fill, 1.6) +
        s.onTop(
          x,
          y,
          1.1,
          `<path d="M1.6 1.75H11.2M1.6 3.1H8.4" stroke="${text}" stroke-width=".48" stroke-linecap="round"/>`,
        );
      return [
        s.person(-10.4, -2.8, 0, people.blue, 1.2),
        say(-7.6, -5.2, paper, "var(--scene-text)"),
        say(-9.7, 3, orange, "#fff"),
        s.agent(6.6, 3, 0, yellow, { height: 4.8 }),
      ].join("");
    },
  },

  connect: {
    title:
      "An agent in the middle, wired to a code host, a chat, a model and a set of tools.",
    ...small,
    k: 9.86,
    origin: [193, 144],
    draw(s) {
      const arm = 12.6;
      return [
        s.wire([
          [-arm, 0, 0],
          [arm, 0, 0],
        ]),
        s.wire([
          [0, -arm, 0],
          [0, arm, 0],
        ]),
        service(s, -arm - 2.8, -2.8, signs.code, 5.6),
        service(s, -2.8, -arm - 2.8, signs.chat, 5.6),
        s.shadow(-5, -5, 10, 10, 1.4),
        s.box(-5, -5, 0, 10, 10, 1.2, paper, 1.8),
        s.agent(-3.4, -3.4, 1.2, orange, { size: 6.8, height: 6.2 }),
        service(s, -2.8, arm - 2.8, signs.model, 5.6),
        service(s, arm - 2.8, -2.8, signs.tools, 5.6),
      ].join("");
    },
  },

  administer: {
    title: "A person beside a panel of switches and a lock.",
    ...small,
    k: 9.05,
    origin: [197, 128],
    draw(s) {
      const row = (y: number, on: boolean) =>
        s.onTop(
          -9.6,
          y,
          0.02,
          `<rect width="13.4" height="3.7" rx="1" fill="var(--scene-recess)"/>${s.lines(
            [
              [1.5, 1.35, 4.8],
              [1.5, 2.45, 3],
            ],
          )}<rect x="7.8" y=".75" width="4.6" height="2.2" rx="1.1" fill="${on ? "#1c9a5b" : "var(--scene-muted)"}"/>`,
        ) + s.box(on ? 0.6 : -1.6, y + 0.95, 0.05, 1.8, 1.8, 0.7, paper, 0.9);
      return [
        s.plate(-11.2, -8, 22.4, 17),
        row(-6.2, true),
        row(-1.6, true),
        row(3, false),
        s.shadow(5.2, -4.4, 2.8, 7.4, 3.6),
        lock(s, 5.2, -2.8, 0),
        s.person(4.6, 11.2, -1, people.ink, 1.2),
      ].join("");
    },
  },

  host: {
    title:
      "Your server and the machines your agents use stand inside your own network; a code host and a model connect to it.",
    width: 900,
    height: 560,
    k: 12.17,
    origin: [476, 289],
    draw(s) {
      return [
        s.wire(
          [
            [-10.5, 6, 0],
            [-10.5, 20, 0],
          ],
          "dotted",
        ),
        s.wire(
          [
            [-10.5, -6, 0],
            [-10.5, -20, 0],
          ],
          "dotted",
        ),
        service(s, -13.5, -25, signs.code),
        s.plate(-19, -13, 38, 27, paper, 1.4),
        service(s, -13.5, 18.5, signs.model),
        s.onTop(
          -19,
          -13,
          0,
          '<rect x="1.3" y="1.3" width="35.4" height="24.4" rx="1.2" fill="none" stroke="#ea6a2f" stroke-width=".22" stroke-dasharray=".8 .7"/>',
        ),
        s.wire([
          [-6, -1.6, 0],
          [9.8, -1.6, 0],
          [9.8, -4.6, 0],
        ]),
        s.wire([
          [9.8, -1.6, 0],
          [9.8, 4, 0],
        ]),
        s.wire(
          [
            [-10.5, 4, 0],
            [-10.5, 12.4, 0],
          ],
          "dotted",
        ),
        server(s, -15, -5),
        s.person(-1.6, -8.4, 0, people.green, 1.15),
        s.agent(7, -10.4, 0, yellow, { delay: -1 }),
        s.person(-4.6, 9, 0, people.ink, 1.15),
        s.agent(7, 4, 0, blue, { delay: -2.4 }),
      ].join("");
    },
  },

  crew: {
    title: "A lead agent with three agents around one plan.",
    ...small,
    k: 6.68,
    origin: [194, 138],
    draw(s) {
      return sorted([
        [-20, s.plate(-13.5, -13.5, 27, 27)],
        [
          -19,
          s.wire([
            [-8, 0, 0],
            [8, 0, 0],
          ]) +
            s.wire([
              [0, -8, 0],
              [0, 8, 0],
            ]),
        ],
        [-9, s.agent(-12, -3, 0, paper, { size: 6, height: 7.4, cap: orange })],
        [-8.9, s.agent(-2.5, -11.8, 0, yellow, { size: 5, height: 4.6 })],
        [0, planOnTable(s)],
        [8.9, s.agent(-2.5, 6.8, 0, blue, { size: 5, height: 4.6, delay: -2 })],
        [
          9,
          s.agent(6.8, -2.5, 0, ink, {
            size: 5,
            height: 4.6,
            cap: orange,
            delay: -1,
          }),
        ],
      ]);
    },
  },

  machine: {
    title:
      "A computer with two agents on it, each inside its own container walls.",
    ...small,
    k: 8.96,
    origin: [188, 129],
    draw(s) {
      const container = (y: number, fill: typeof paper, delay: number) => {
        const [x, w, h] = [-4.6, 9.2, 3];
        return [
          s.onTop(
            x,
            y,
            0.02,
            `<rect width="${w}" height="${w}" rx="1" fill="var(--scene-recess)"/>`,
          ),
          // Back walls, the agent, then low front walls.
          s.box(x, y, 0, w, 0.7, h, orange, 0.3),
          s.box(x, y, 0, 0.7, w, h, orange, 0.3),
          s.agent(x + 2, y + 2, 0, fill, { size: 5.2, height: 4.8, delay }),
          s.box(x, y + w - 0.7, 0, w, 0.7, 1, orange, 0.3),
          s.box(x + w - 0.7, y, 0, 0.7, w, 1, orange, 0.3),
        ].join("");
      };
      return [
        s.shadow(-7, -12.6, 14, 25, 3, 1, -2.4),
        s.box(-7, -12.6, -2.4, 14, 25, 2.4, ink, 1.6),
        s.onRight(
          7,
          11,
          -0.7,
          `<rect width="6" height="1" rx=".5" fill="#0b0a09"/>${[1, 2.1, 3.2].map((x, index) => `<circle cx="${x}" cy=".5" r=".26" fill="${index ? "#ff8a52" : "#3ad07f"}"/>`).join("")}`,
        ),
        container(-11, yellow, -1),
        container(1.4, blue, -2),
      ].join("");
    },
  },

  gate: {
    title:
      "A plan passes a gate where two people stand; after it, the plan carries a green tick.",
    ...small,
    k: 10.42,
    origin: [195, 145],
    draw(s) {
      const B = Stage.BELT;
      return [
        s.belt(-15.5, -1.9, 31, 3.8, "x"),
        s.gate(0, 0, "back"),
        s.person(5.4, -5.4, 0, people.paper, 1.2),
        s.sheet(-11.4, 0, B),
        s.sheet(-5.4, 0, B),
        s.sheet(0.4, 0, B, true),
        s.gate(0, 0, "front"),
        s.sheet(6.6, 0, B, true),
        s.sheet(12.6, 0, B, true),
        s.person(-5, 5.4, 0, people.blue, 1.2),
      ].join("");
    },
  },

  "agent-setup": {
    title:
      "An agent types a setup command into a terminal while a person watches.",
    ...small,
    k: 7.65,
    origin: [194, 170],
    draw(s) {
      return [
        s.plate(-12, -9.6, 24, 19.4),
        screen(
          s,
          -9.4,
          7,
          15.4,
          11.6,
          `<path d="M1.4 1.7L2.3 2.5L1.4 3.3" fill="none" stroke="#ff8a52" stroke-width=".42" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.4 2.5H10.6" stroke="#fff" stroke-width=".5" stroke-linecap="round"/><path d="M1.5 4.6H9M1.5 6.1H7.2" stroke="#85888f" stroke-width=".42" stroke-linecap="round"/><g transform="translate(1.95 8)"><circle r=".68" fill="#1c9a5b"/><path d="M-.3 0L-.08 .22L.32 -.22" fill="none" stroke="#fff" stroke-width=".17" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M3.4 8H8.4" stroke="#62d694" stroke-width=".45" stroke-linecap="round"/>`,
        ),
        s.person(4.4, -5.6, 0, people.green, 1.2),
        s.agent(0.6, 1.4, 0, yellow, { size: 6, height: 5.4 }),
      ].join("");
    },
  },

  litto: {
    title: "Litto, a dark rounded block with two eyes, reading a page.",
    ...small,
    k: 9.46,
    origin: [234, 172],
    draw(s) {
      return [
        s.shadow(-6, -6, 11, 11, 6),
        s.box(-6, -6, 0, 11, 11, 8.6, ink, 3.1),
        s.onRight(
          5,
          4.6,
          7.1,
          [2.2, 5.5]
            .map(
              (x) =>
                `<rect class="scene-eye" x="${x}" y="1.7" width="1.4" height="3.2" rx=".7" fill="#fff"/>`,
            )
            .join(""),
        ),
        s.shadow(-9.5, 8.6, 7.4, 5.2, 1.4),
        s.box(-9.5, 8.6, 0.6, 7.4, 5.2, 0.6, paper, 0.9),
        s.onTop(
          -9.5,
          8.6,
          1.2,
          `${s.lines([
            [1.2, 1.5, 4.8],
            [1.2, 2.6, 3.6],
          ])}<rect x="1.1" y="3.4" width="2.6" height=".9" rx=".4" fill="#ea6a2f"/>`,
        ),
      ].join("");
    },
  },

  // Figures in a row, to stand on the edge of a window.
  person: {
    title: "A person.",
    width: 80,
    height: 76,
    k: 13,
    origin: [28, 64],
    draw: (s) => s.person(0, 0, 0, people.paper),
  },
  team: {
    title: "Three people.",
    width: 216,
    height: 76,
    k: 13,
    origin: [28, 64],
    draw: (s) =>
      [people.blue, people.ink, people.yellow]
        .map((who, index) => s.person(index * 2.6, index * -2.6, 0, who))
        .join(""),
  },
  trio: {
    title: "Three agents.",
    width: 372,
    height: 104,
    k: 9,
    origin: [52, 48],
    draw: (s) =>
      [yellow, paper, blue]
        .map((fill, index) =>
          s.agent(index * 6.7, index * -6.7, 0, fill, { delay: -index }),
        )
        .join(""),
  },
  task: {
    title: "Three people and three agents around one task.",
    width: 580,
    height: 400,
    k: 12.45,
    origin: [277, 240],
    draw(s) {
      const at = (degrees: number) => {
        const turn = (degrees * Math.PI) / 180;
        return [11.5 * Math.cos(turn), 11.5 * Math.sin(turn)] as const;
      };
      const agent = (
        degrees: number,
        fill: typeof paper,
        delay: number,
        cap = ink,
      ) => {
        const [x, y] = at(degrees);
        return [
          x + y,
          s.agent(x - 2.8, y - 2.8, 0, fill, { delay, cap }),
        ] as const;
      };
      const person = (degrees: number, who: typeof people.blue) => {
        const [x, y] = at(degrees);
        return [x + y, s.person(x, y, 0, who, 1.55)] as const;
      };
      return sorted([
        person(180, people.blue),
        agent(238, blue, -1),
        person(290, people.paper),
        agent(345, yellow, -2.2),
        person(52, people.ink),
        agent(118, paper, -3.1, orange),
        [
          0,
          s.shadow(-4.6, -3.2, 9.2, 6.4, 1.6, 1.15) +
            s.box(-4.6, -3.2, 0.4, 9.2, 6.4, 0.7, paper, 0.9) +
            s.onTop(
              -4.6,
              -3.2,
              1.1,
              '<path d="M1.3 1.6H5.6M1.3 3H7.6M1.3 4.4H4.6" stroke="#15130f" stroke-width=".5" stroke-linecap="round"/>',
            ),
        ],
      ]);
    },
  },

  lost: {
    title: "A belt that ends in the air, and a parcel that fell beside it.",
    ...small,
    k: 9.63,
    origin: [244, 169],
    draw(s) {
      return [
        s.belt(-22, -1.9, 21, 3.8, "x"),
        s.parcel(-13, 0, Stage.BELT),
        s.parcel(-6, 0, Stage.BELT),
        s.shadow(5.6, 2, 2.3, 2.3, 2),
        s.parcel(6.8, 3.2, 0),
        s.person(5.6, -4.4, 0, people.blue, 1.25),
      ].join("");
    },
  },
} satisfies Record<string, Drawing>;

export type SceneName = keyof typeof drawings;

function planOnTable(s: Stage) {
  return (
    s.shadow(-3.2, -2.5, 6.4, 5, 1) +
    s.box(-3.2, -2.5, 0.2, 6.4, 5, 0.5, paper, 0.7) +
    s.onTop(
      -3.2,
      -2.5,
      0.7,
      '<path d="M1 1.3H4M1 2.5H5.2M1 3.7H3.4" stroke="#15130f" stroke-width=".42" stroke-linecap="round"/>',
    )
  );
}

function lock(s: Stage, x: number, y: number, z: number) {
  // The shackle behind the body, drawn on the wall it stands in.
  return (
    s.onRight(
      x + 1.4,
      y + 5.8,
      z + 9.4,
      '<path d="M1.6 5V2.9A2.1 2.1 0 0 1 5.8 2.9V5" fill="none" stroke="var(--scene-ink-left)" stroke-width="1"/>',
    ) +
    s.box(x, y - 1.6, z, 2.8, 7.4, 5.4, orange, 0.8) +
    s.onRight(
      x + 2.8,
      y + 5.8,
      z + 5.4,
      '<circle cx="3.7" cy="2.3" r=".75" fill="#15130f"/><path d="M3.7 2.4V3.9" stroke="#15130f" stroke-width=".7" stroke-linecap="round"/>',
    )
  );
}
