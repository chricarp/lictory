import {
  BookOpen,
  Bookmark,
  ChevronRight,
  CircleCheck,
  GitPullRequest,
  Loader,
  Pencil,
  SquareKanban,
} from "lucide-react";
import type { ReactNode } from "react";
import { Agent, Avatar, Button, Chip, Still } from "./kit";
import "./tools.css";
export function Board() {
  const card = (
    id: string,
    title: string,
    status: ReactNode,
    chips: ReactNode,
    who?: ReactNode,
  ) => (
    <div className="s-item">
      <div className="s-row">
        <span className="s-type">
          <Bookmark />
        </span>
        <code className="s-quiet">{id}</code>
        <span className="s-end">{who}</span>
      </div>
      <b>{title}</b>
      {status}
      <div className="s-row">{chips}</div>
    </div>
  );
  return (
    <Still name="board">
      <div className="s-bar">
        <span className="s-quiet">Billing</span>
        <ChevronRight className="s-quiet" />
        <SquareKanban />
        <b className="s-h">Board</b>
      </div>
      <div className="s-lanes">
        <div>
          <div className="s-row">
            <Loader style={{ color: "var(--app-warning)" }} />
            In Progress <span className="s-quiet">1</span>
          </div>
          {card(
            "BIL-42",
            "Retry failed payments",
            <div className="s-row">
              <Agent size={18} />
              <i className="s-dot" data-tone="info" />
              Forge is working
            </div>,
            <Chip tone="good">
              <CircleCheck />
              Spec: ready
            </Chip>,
          )}
        </div>
        <div>
          <div className="s-row">
            <Loader style={{ color: "var(--app-cobalt)" }} />
            Code review <span className="s-quiet">1</span>
          </div>
          {card(
            "BIL-41",
            "Send a receipt",
            null,
            <Chip>
              <GitPullRequest />
              #127 <CircleCheck />
            </Chip>,
            <Avatar name="Lena" size={18} />,
          )}
        </div>
      </div>
    </Still>
  );
}
export function Space() {
  return (
    <Still name="space">
      <div className="s-bar">
        <BookOpen className="s-quiet" />
        <span className="s-quiet">Billing</span>
        <ChevronRight className="s-quiet" />
        Payments handbook
        <span className="s-end">
          <Button>
            <Pencil />
            Edit
          </Button>
        </span>
      </div>
      <div className="s-paper">
        <b>Payments handbook</b>
        <b className="s-heading">Retries</b>
        <p>The bank blocks a card after the fourth attempt.</p>
        <p>Check with #payments before changing a limit.</p>
      </div>
    </Still>
  );
}
