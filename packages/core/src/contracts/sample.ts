export const sampleTasks = [
  {
    title: "Fix the failing test",
    way: "solo",
    prompt:
      "Run node --test. The walk planner overstates time in the sun. Fix the calculation without weakening the tests. Explain the bug with an example. If a browser is available, hand over a screenshot of the corrected planner.",
  },
  {
    title: "Add a golden hour reminder",
    way: "review",
    prompt:
      "Show when the last hour of daylight begins, updating as sunset changes. Add a test and ask the reviewer to check the change and edge cases. Fix any issues. Run node --test. If a browser is available, hand over a screenshot of the result.",
  },
  {
    title: "Design a daylight meter",
    way: "compare",
    prompt:
      "You and one guest should each build a different visual meter for the fraction of a day spent in daylight. Work in separate worktrees. Keep it accessible. Run node --test. Show both approaches, with screenshots if a browser is available. Ask me which to use before finishing.",
  },
] as const;
