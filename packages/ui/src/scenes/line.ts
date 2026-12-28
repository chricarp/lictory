import { materials, people, Stage } from "@lictory/ui/scenes/stage";

/** How far the work moves in one step of the line, in units. */
const STEP = 8;
const LANES = [-9, 0, 9] as const;

/**
 * The whole product in one picture: written plans come along a belt, people
 * let them through a gate, a lead hands them to agents, checks run, and a
 * person lets the finished changes through a second gate.
 *
 * "wide" climbs through the agents to the right, for desktops; "tall" falls
 * through them to the left and fits a phone.
 */
export function drawLine(
  stage: Stage,
  layout: "wide" | "tall",
  reach: { before: number; after: number },
) {
  const tall = layout === "tall";
  const { belt, checks } = tall
    ? { belt: { from: -8.6, to: 13.5 }, checks: 9.6 }
    : { belt: { from: -12, to: 12 }, checks: -17 };
  const hub = tall ? -13.6 : 10;
  const inbound = hub + 2.5;
  const outbound = checks + 2.5;
  const firstGate = tall ? -24.5 : -26;
  const lastGate = tall ? 24.2 : 24;
  const B = Stage.BELT;

  const first = () => {
    const from = -reach.before;
    const drawn = [
      stage.belt(from, inbound - 1.9, -12.5 - from, 3.8, "x", STEP),
      stage.gate(firstGate, inbound, "back"),
      stage.person(firstGate + 6.2, inbound - 5, 0, people.paper, 1.12),
    ];
    const start =
      firstGate - STEP * Math.ceil((reach.before + firstGate) / STEP);
    for (let x = start; x < -8; x += STEP) {
      const approved = x === firstGate - STEP ? "scene-stamp" : x >= firstGate;
      drawn.push(
        stage.moving([STEP, 0, 0], stage.sheet(x, inbound, B, approved)),
      );
      if (x === firstGate) drawn.push(stage.gate(firstGate, inbound, "front"));
    }
    drawn.push(
      stage.person(firstGate - 5.4, inbound + 5, 0, people.blue, 1.12),
      stage.person(firstGate - 1.4, inbound + 6.8, 0, people.yellow, 1.12),
    );
    return drawn.join("");
  };

  const lead = () => {
    const lamps = Array.from(
      { length: 9 },
      (_, index) =>
        `<circle cx="${1.6 + index * 2.375}" cy=".75" r=".3" fill="#ff8a52"/>`,
    ).join("");
    return [
      stage.shadow(-12.5, hub, 25, 5, 3.4, 1.15),
      stage.box(-12.5, hub, 0, 25, 5, 3.4, materials.ink, 0.7),
      tall
        ? LANES.map((x) =>
            stage.onLeft(x - 2, hub + 5, 3.05, stage.doorway(4, 2.2)),
          ).join("")
        : stage.onLeft(
            -11.1,
            hub + 5,
            2.75,
            `<rect width="22.2" height="1.5" rx=".75" fill="#0b0a09"/>${lamps}`,
          ),
      stage.agent(-2.5, hub, 3.4, materials.paper, {
        size: 5,
        height: 4.2,
        cap: materials.orange,
        shadow: 0,
        delay: -2.6,
      }),
    ].join("");
  };

  const lanes = () => {
    const by = [0, tall ? STEP : -STEP, 0] as const;
    const fills = [materials.yellow, materials.paper, materials.blue] as const;
    const drawn = [
      ...LANES.map((x) =>
        stage.belt(x - 1.7, belt.from, 3.4, belt.to - belt.from, "y", by[1]),
      ),
      ...LANES.map((x) => stage.shadow(x - 2.8, -3, 5.6, 6, 5.6, 1.15)),
    ];
    LANES.forEach((x, index) => {
      const delay = index * 0.16;
      const opening = (y: number, half: number, top: number) =>
        [
          [x - half, y, 0.85],
          [x + half, y, 0.85],
          [x + half, y, top],
          [x - half, y, top],
        ] as const;
      const sheet = (y: number) =>
        stage.moving(by, stage.sheet(x, y, B, true), delay);
      const parcel = (y: number) =>
        stage.moving(by, stage.parcel(x, y, B), delay);
      const agent = stage.agent(x - 2.8, -2.8, 0, fills[index]!, {
        height: 5.6,
        port: true,
        shadow: 0,
        delay: -index * 1.1,
      });
      if (tall)
        drawn.push(
          stage.emerging(
            opening(belt.from, 2, 3.05),
            [0, 40, 0],
            sheet(-13.4) + sheet(-5.4),
          ),
          agent,
          stage.emerging(
            opening(2.8, 1.75, 3.75),
            [0, 40, 0],
            parcel(-1.4) + parcel(6.6),
          ),
        );
      else
        drawn.push(
          stage.emerging(
            opening(-12, 1.6, 4),
            [0, 40, 0],
            parcel(-8.1) + parcel(-0.1),
          ),
          agent,
          stage.emerging(
            opening(2.8, 1.75, 3.75),
            [0, 40, 0],
            sheet(5.8) + sheet(13.8),
          ),
        );
    });
    return drawn.join("");
  };

  const quality = () => {
    const lamps = (lying: boolean, r: number, y: number, every: number) =>
      Array.from({ length: 6 }, (_, index) =>
        stage.passed(every * (index + 0.5), y, r, { lying }),
      ).join("");
    return [
      stage.shadow(-12.5, checks, 25, 5, 5, 1.15),
      stage.box(-12.5, checks, 0, 25, 5, 5, materials.paper, 0.7),
      tall
        ? stage.onLeft(
            -9.6,
            checks + 5,
            3.9,
            `<rect width="19.2" height="2.2" rx=".6" fill="#15130f"/>${lamps(false, 0.66, 1.1, 3.2)}`,
          )
        : LANES.map((x) =>
            stage.onLeft(x - 1.6, checks + 5, 4, stage.doorway(3.2, 3.1)),
          ).join("") +
          stage.onTop(
            -11.2,
            checks + 1,
            5,
            `<rect width="22.4" height="3" rx=".6" fill="#15130f"/>${lamps(true, 0.85, 1.5, 3.73)}`,
          ),
      stage.onRight(12.5, checks + 4.35, 4.2, stage.doorway(3.7, 3.3)),
    ].join("");
  };

  const last = () => {
    const parcels = (from: number, to: number) => {
      const drawn = [];
      for (let x = from; x < to; x += STEP)
        drawn.push(
          stage.moving(
            [STEP, 0, 0],
            stage.parcel(
              x,
              outbound,
              B,
              x === lastGate - STEP ? "scene-stamp" : x >= lastGate,
            ),
          ),
        );
      return drawn.join("");
    };
    return [
      stage.belt(12.6, outbound - 1.9, reach.after - 12.6, 3.8, "x", STEP),
      stage.gate(lastGate, outbound, "back"),
      stage.emerging(
        [
          [12.5, outbound - 2, 0.85],
          [12.5, outbound + 2, 0.85],
          [12.5, outbound + 2, 4.2],
          [12.5, outbound - 2, 4.2],
        ],
        [160, 0, 0],
        parcels(lastGate - 2 * STEP, lastGate + 1),
      ),
      stage.gate(lastGate, outbound, "front"),
      parcels(lastGate + STEP, reach.after - 2),
    ].join("");
  };

  const watcher = stage.person(
    lastGate + (tall ? 4.6 : 1.5),
    outbound - 6,
    0,
    people.paper,
    1.12,
  );
  const merger = stage.person(
    lastGate + (tall ? -4.6 : -1.8),
    outbound + 6.4,
    0,
    people.ink,
    1.12,
  );
  return tall
    ? [first(), lead(), lanes(), quality(), watcher, last(), merger].join("")
    : [
        stage.chimney(-8, checks + 0.2, 2, 6.2),
        stage.chimney(-3.4, checks + 0.2, 2, 4.8),
        quality(),
        watcher,
        last(),
        merger,
        lanes(),
        first(),
        lead(),
      ].join("");
}
