import {
  Bell,
  Bookmark,
  Bot,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  FileDiff,
  LayoutList,
  Server,
  SquareTerminal,
} from "lucide-react";
import type { ReactNode } from "react";
import { Agent } from "./kit";
export function Bar({
  back = false,
  itemKey = "BIL-42",
}: {
  back?: boolean;
  itemKey?: string;
}) {
  return (
    <div className="s-bar">
      {back ? (
        <ChevronLeft />
      ) : (
        <>
          <span className="s-quiet s-wide">All items</span>
          <ChevronRight className="s-wide s-quiet" />
          <ChevronLeft className="s-phone" />
        </>
      )}
      <span className="s-type">
        <Bookmark />
      </span>
      <code>{itemKey}</code>
      <span className="s-end">
        <span className="s-tool s-wide">
          <Bell />
          Watching
        </span>
        <span className="s-tool">
          <Ellipsis />
        </span>
      </span>
    </div>
  );
}
export function Title({
  tone,
  status,
  tab,
  extra,
}: {
  tone: string;
  status: ReactNode;
  tab: "Changes" | "Workspace" | "Activity";
  extra?: ReactNode;
}) {
  const tabs = [
    ["Overview", LayoutList],
    ["Activity", Bot],
    ["Changes", FileDiff],
    ["Workspace", SquareTerminal],
  ] as const;
  return (
    <>
      <div className="s-title">
        <b>Retry failed payments</b>
        <span className="s-end s-row">
          <i className="s-dot" data-tone={tone} />
          {status}
          {extra}
        </span>
      </div>
      <div className="s-tabs">
        {tabs.map(([name, Icon]) => (
          <span key={name} data-selected={name === tab ? "" : undefined}>
            <Icon className="s-tabicon" />
            {name}
            {name === "Changes" && tab === "Changes" && (
              <span className="s-count">1</span>
            )}
          </span>
        ))}
      </div>
    </>
  );
}
export const By = () => (
  <>
    <b>Forge</b>
    <span className="s-quiet">
      <span>· Developer </span>· via Dev
    </span>
  </>
);

export function Session() {
  return (
    <div className="s-row s-session">
      <Agent />
      <By />
      <span className="s-end s-quiet s-row">
        <Server />
        studio-01
      </span>
    </div>
  );
}

export const question = "Should I retry a card that was reported stolen?";
