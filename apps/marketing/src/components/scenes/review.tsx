import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Plus,
  ShieldCheck,
  X,
} from "lucide-react";
import { Agent, Avatar, Button, Chip, Still } from "./kit";
import { Bar, Session } from "./item";
import { Subagents } from "./crew";
import "./review.css";

export function Question() {
  return (
    <Still name="excerpt">
      <Bar back />
      <div className="s-excerpt-body">
        <div className="s-row s-text-bar">
          <b>Specification</b> Revision 2
        </div>
        <div className="s-prose">
          A payment is tried <mark>a few times</mark> before it fails.
        </div>
        <div className="s-thread s-blocking">
          <div className="s-row">
            <Chip tone="danger">
              <CircleAlert />
              Blocking
            </Chip>
            <span className="s-small s-quiet">Behavior</span>
            <span className="s-end">
              <Button look="ghost">
                <CircleCheck />
                Resolve
              </Button>
            </span>
          </div>
          <div className="s-quote">a few times</div>
          <div className="s-message">
            <Avatar name="Lena" />
            <div>
              <b>Lena Ortiz</b>{" "}
              <span className="s-quiet s-small">just now</span>
              <div>How many is a few?</div>
            </div>
          </div>
        </div>
      </div>
    </Still>
  );
}

export function Approval() {
  return (
    <Still name="excerpt">
      <Bar back itemKey="BIL-41" />
      <div className="s-excerpt-body">
        <div className="s-row s-quiet">
          <b>Review</b> · Revision 2
          <span className="s-row s-end s-small">
            <Plus />
            Request
          </span>
        </div>
        <div className="s-thread s-review">
          <div className="s-row">
            <ShieldCheck className="s-passed" />
            <b>Engineering</b>
            <span className="s-end s-small s-quiet">Approved</span>
          </div>
          <div className="s-row s-passed s-small">
            <Check />
            Dev Patel
          </div>
        </div>
        <div className="s-thread s-review">
          <div className="s-row">
            <CircleDashed className="s-quiet" />
            <b>QA</b>
            <span className="s-row s-end s-small s-quiet">
              Requested
              <X />
            </span>
          </div>
          <div className="s-row s-quiet s-small">
            <Avatar name="Lena" size={16} />
            Lena Ortiz
          </div>
          <div className="s-small s-quiet">
            Lena Ortiz approved revision 1 · outdated
          </div>
        </div>
        <div className="s-row s-small s-quiet">
          <ChevronRight />1 earlier approval
        </div>
      </div>
    </Still>
  );
}

export function Ready() {
  return (
    <Still name="excerpt">
      <Bar back />
      <div className="s-excerpt-body">
        <b className="s-quiet">Readiness</b>
        {[
          "The specification is not empty",
          "No blocking discussion is open",
          "At least one required review is requested",
        ].map((label) => (
          <div key={label} className="s-row">
            <CircleCheck className="s-passed" />
            {label}
          </div>
        ))}
        <div className="s-row s-outstanding">
          <CircleDashed />
          <div>
            Every required review approved the current revision
            <div className="s-quiet s-small">Waiting on QA for revision 3</div>
          </div>
        </div>
      </div>
    </Still>
  );
}

export function Revisions() {
  return (
    <Still name="excerpt">
      <div className="s-excerpt-body">
        <div>
          <div className="s-rev">
            <b>Revision 3</b> · Three tries
          </div>
          <div className="s-small s-quiet">Dev Patel · just now · current</div>
        </div>
        <div>
          <Button>
            Compare with revision 2<ChevronDown />
          </Button>
        </div>
        <b>Behavior</b>
        <div className="s-diff">
          <div data-line="removed">
            <small>Before · Revision 2</small>A payment is tried{" "}
            <del>a few</del> times before it fails.
          </div>
          <div data-line="added">
            <small>After · Revision 3</small>A payment is tried <ins>three</ins>{" "}
            times before it fails.
          </div>
        </div>
      </div>
    </Still>
  );
}

export function Activity() {
  return (
    <Still name="excerpt">
      <Bar back />
      <Session />
      <div className="s-excerpt-body">
        <div className="s-row">
          <Agent />
          I’ll use one payment ID for all three attempts.
        </div>
        <Subagents done />
        <span className="s-quiet">
          · Opened pull request #128: Retry failed payments
        </span>
      </div>
    </Still>
  );
}

export function History() {
  const entries = [
    ["Dev", "merged pull request #128", "now"],
    ["Lena", "approved pull request #128", "2m"],
    ["Forge", "opened pull request #128", "5m"],
    ["Lena", "approved revision 3 for QA", "34m"],
    ["Dev", "accepted Lena Ortiz’s suggestion", "40m"],
  ] as const;
  return (
    <Still name="excerpt">
      <Bar back />
      <div className="s-excerpt-body">
        <div className="s-row s-quiet">
          <b>History</b>
        </div>
        {entries.map(([actor, event, time]) => (
          <div key={event} className="s-row s-event">
            {actor === "Forge" ? (
              <Agent size={16} />
            ) : (
              <Avatar name={actor} size={16} />
            )}
            <span>
              <b>
                {actor === "Dev"
                  ? "Dev Patel"
                  : actor === "Lena"
                    ? "Lena Ortiz"
                    : "Forge"}
              </b>{" "}
              {event}{" "}
              {actor === "Forge" && (
                <span className="s-quiet">· via Dev Patel</span>
              )}
            </span>
            <span className="s-end s-quiet s-small">{time}</span>
          </div>
        ))}
      </div>
    </Still>
  );
}
