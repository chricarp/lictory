import {
  Bell,
  BookOpen,
  Boxes,
  Check,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Columns3,
  FileText,
  GitMerge,
  GitPullRequest,
  History,
  Inbox,
  MessagesSquare,
  Monitor,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@lictory/core/lib/utils";

// Small views of the product beside the text they show: one piece of work,
// BIL-42, with fictional people. Each is one picture to a screen reader, so
// `label` says what the text next to it does not.

function View({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      className={cn("product-view view", className)}
    >
      {children}
    </div>
  );
}

function Bar({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="view-bar">
      {children}
      {end ? <span>{end}</span> : null}
    </div>
  );
}

const people = { Lena: "Lena Ortiz", Dev: "Dev Patel" } as const;

function Person({ name }: { name: keyof typeof people }) {
  return (
    <i className="view-person" data-name={name}>
      {name[0]}
    </i>
  );
}

function Agent({ name }: { name: "Forge" | "Tester" | "Reviewer" }) {
  return (
    <i className="view-agent" data-name={name}>
      {name[0]}
    </i>
  );
}

function Message({
  name,
  note,
  children,
}: {
  name: keyof typeof people;
  note: string;
  children: ReactNode;
}) {
  return (
    <div className="view-message">
      <Person name={name} />
      <div>
        <b>{people[name]}</b> <span className="view-quiet">{note}</span>
        <p>{children}</p>
      </div>
    </div>
  );
}

const state = {
  passed: <CircleCheck className="view-passed" />,
  waiting: <CircleDot className="view-waiting" />,
};

function Line({
  is,
  children,
  end,
}: {
  is: keyof typeof state;
  children: ReactNode;
  end?: string;
}) {
  return (
    <div className="view-line">
      {state[is]}
      {children}
      {end ? <span className="view-quiet">{end}</span> : null}
    </div>
  );
}

const views = {
  message: (
    <View label="A message in #payments, promoted to the proposal BIL-42.">
      <Bar>
        <b># payments</b>
      </Bar>
      <div className="view-body">
        <Message name="Lena" note="9:14">
          Some cards fail once and work a minute later. Can we retry?
        </Message>
        <Message name="Dev" note="9:21">
          Promoted this to a proposal
        </Message>
        <div className="view-card">
          <CircleDashed /> BIL-42 <span className="view-quiet">Proposal</span>
          <b>Retry failed payments</b>
        </div>
      </div>
    </View>
  ),
  question: (
    <View label="A discussion on the words “a few times” of BIL-42, which blocks the item.">
      <Bar end="Revision 2">
        <FileText /> <b>BIL-42</b>
      </Bar>
      <div className="view-body">
        <p className="view-text">
          A payment is tried <mark>a few times</mark> before it fails.
        </p>
        <div className="view-thread">
          <Message name="Lena" note="QA">
            How many is a few?
          </Message>
          <Line is="waiting">Blocking until resolved</Line>
        </div>
      </div>
    </View>
  ),
  approval: (
    <View label="Engineering approved revision 3 of BIL-42. QA approved revision 2 and needs to look again.">
      <Bar end="Revision 3">
        <FileText /> <b>BIL-42</b>
      </Bar>
      <div className="view-body">
        <p className="view-text">
          A payment is tried <del>a few</del> <ins>three</ins> times before it
          fails.
        </p>
        <div className="view-lines">
          <Line is="passed" end="Revision 3">
            Engineering
          </Line>
          <Line is="waiting" end="Approved revision 2">
            QA
          </Line>
        </div>
      </div>
    </View>
  ),
  ready: (
    <View label="Readiness of BIL-42: three checks pass, and the approval of QA is missing.">
      <Bar end="3 of 4">
        <FileText /> <b>Readiness</b>
      </Bar>
      <div className="view-body view-lines">
        <Line is="passed">Has text</Line>
        <Line is="passed">No blocking discussion</Line>
        <Line is="passed">Engineering approved</Line>
        <Line is="waiting">QA has not approved</Line>
      </div>
    </View>
  ),
  diff: (
    <View label="Revision 3 of BIL-42 compared with revision 2.">
      <Bar end="2 → 3">
        <History /> <b>Compare revisions</b>
      </Bar>
      <div className="view-body">
        <p className="view-text">
          A payment is tried <del>a few</del> <ins>three</ins> times before it
          fails.
        </p>
        <p className="view-text">
          <ins>The customer is charged only once.</ins>
        </p>
        <Line is="passed" end="Dev Patel">
          Suggestion accepted
        </Line>
      </div>
    </View>
  ),
  agent: (
    <View label="The agent Forge works on BIL-42 with two helpers and opens a pull request.">
      <Bar
        end={
          <>
            <Monitor /> studio-01
          </>
        }
      >
        <Agent name="Forge" /> <b>Forge</b>
      </Bar>
      <div className="view-body">
        <p>I’ll use the same payment ID for all three attempts.</p>
        <div className="view-crew">
          <div className="view-line">
            <Agent name="Tester" /> Tester
            <span className="view-quiet">Test the third failure</span>
          </div>
          <div className="view-line">
            <Agent name="Reviewer" /> Reviewer
            <span className="view-quiet">Check for double charges</span>
          </div>
        </div>
        <div className="view-line">
          <GitPullRequest className="view-passed" /> Opened pull request #128
        </div>
      </div>
    </View>
  ),
  history: (
    <View label="The history of BIL-42, from an accepted suggestion to the merge.">
      <Bar>
        <History /> <b>History</b>
      </Bar>
      <div className="view-body view-lines">
        <div className="view-line">
          <Person name="Dev" /> Accepted a suggestion
        </div>
        <div className="view-line">
          <Person name="Lena" /> Approved revision 3
        </div>
        <div className="view-line">
          <Agent name="Forge" /> Opened #128
          <span className="view-quiet">via Dev Patel</span>
        </div>
        <div className="view-line">
          <Person name="Dev" /> Merged #128
          <GitMerge className="view-merged" />
        </div>
      </div>
    </View>
  ),
} as const;

export type ViewName = keyof typeof views;

export function ProductView({ name }: { name: ViewName }) {
  return views[name];
}

/** The parts of Lictory, with the app's own icons. */
export const partIcons = {
  factory: Boxes,
  work: Columns3,
  spaces: BookOpen,
  channels: MessagesSquare,
} as const;

/** The desktop app: a window of its own and a native notification. */
export function DesktopWindow() {
  const entries = [
    [Inbox, "Inbox", "2"],
    [Columns3, "Work"],
    [BookOpen, "Spaces"],
    [MessagesSquare, "Channels"],
    [Boxes, "Factory"],
  ] as const;
  return (
    <div
      role="img"
      aria-label="The desktop app: the Inbox in its own window, and a notification that Forge has a question."
      className="desktop-window"
    >
      <div className="product-view">
        <div className="desktop-bar">
          <i />
          <i />
          <i />
          <span>lictory.example.com</span>
        </div>
        <div className="desktop-side">
          {entries.map(([Icon, name, count]) => (
            <div key={name} data-current={name === "Inbox" || undefined}>
              <Icon /> {name}
              {count ? <span>{count}</span> : null}
            </div>
          ))}
        </div>
        <div className="desktop-main">
          <b>Waiting on you</b>
          <div>
            <Agent name="Forge" />
            <p>
              <b>Should I retry a stolen card?</b>
              <span className="view-quiet">BIL-42 · Forge</span>
            </p>
          </div>
          <div>
            <Person name="Lena" />
            <p>
              <b>Review: Send a receipt</b>
              <span className="view-quiet">BIL-43 · Lena Ortiz</span>
            </p>
          </div>
        </div>
      </div>
      <div className="product-view desktop-notice">
        <Bell />
        <p>
          <b>Forge has a question</b>
          <span className="view-quiet">Should I retry a stolen card?</span>
        </p>
      </div>
    </div>
  );
}

/** A tick in a circle: "yes" in tables and lists. */
export function Tick() {
  return (
    <span className="tick" aria-hidden>
      <Check />
    </span>
  );
}
