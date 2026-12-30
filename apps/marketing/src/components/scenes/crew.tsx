import { ChevronRight } from "lucide-react";
import { Agent } from "./kit";

export const tasks = {
  Forge: "Retry failed payments",
  Reviewer: "Check for double charges",
  Tester: "Test the third failure",
};

export function Subagents({ done = false }: { done?: boolean }) {
  return (
    <>
      {(["Reviewer", "Tester"] as const).map((name) => (
        <div key={name} className="s-row s-delegate">
          <Agent name={name} />
          <div>
            <span className="s-small">
              Handed to <b>{name}</b>
            </span>
            <div>{tasks[name]}</div>
          </div>
          <span className="s-row s-end s-small s-quiet">
            <i className="s-dot" data-tone={done ? "good" : "info"} />
            {done ? "Done" : "Working"}
            <ChevronRight />
          </span>
        </div>
      ))}
    </>
  );
}
