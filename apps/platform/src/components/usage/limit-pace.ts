import type { PlanWindow } from "@lictory/machine-protocol/sign-ins";

export type Pace = {
  // It began again after the last reading, which says nothing about it.
  reset: boolean;
  // How much of the window has passed, in percent: where even use would be.
  elapsed: number | null;
};

export function pace(
  window: Pick<PlanWindow, "minutes" | "resetsAt">,
  checkedAt: string,
  now = Date.now(),
): Pace {
  if (!window.resetsAt) return { reset: false, elapsed: null };
  const ends = Date.parse(window.resetsAt);
  if (ends <= now) return { reset: true, elapsed: null };
  if (!window.minutes) return { reset: false, elapsed: null };
  // At the reading, so that the mark and the bar are of one moment.
  const left = (ends - Date.parse(checkedAt)) / (window.minutes * 60_000);
  return {
    reset: false,
    elapsed: left < 0 || left > 1 ? null : (1 - left) * 100,
  };
}
