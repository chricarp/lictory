import {
  Bot,
  ChevronRight,
  CircleCheck,
  FileDiff,
  GitMerge,
  GitPullRequest,
  LayoutList,
  SquareTerminal,
} from "lucide-react";
import type { ReactNode } from "react";

// The application's own screens, redrawn in HTML so they stay sharp and
// readable at every width: one work item, PAY-2, in its Overview, Workspace
// and Changes tabs. Labels and layout follow the real screens (compare
// apps/docs/public/screenshots/{detail-specification-review,factory-workspace,
// factory-review}.webp). People and agents are fictional.

const people = {
  MC: ["Maria Chen", "#5b3fd6"],
  DP: ["Dev Patel", "#0f766e"],
  SR: ["Sam Rivera", "#c0410f"],
} as const;

function Person({ id }: { id: keyof typeof people }) {
  return (
    <span className="mock-person" style={{ background: people[id][1] }}>
      {id}
    </span>
  );
}

const agents = {
  Forge: "#fdc33f",
  Tester: "#ffffff",
  Reviewer: "#8ea3ff",
} as const;

function Agent({ name }: { name: keyof typeof agents }) {
  return (
    <span className="mock-agent" style={{ background: agents[name] }}>
      {name[0]}
    </span>
  );
}

const tabs = [
  ["Overview", LayoutList],
  ["Activity", Bot],
  ["Changes", FileDiff],
  ["Workspace", SquareTerminal],
] as const;

/** The window of PAY-2, on one of its tabs. */
function ItemWindow({
  tab,
  status,
  tone,
  dark = false,
  children,
}: {
  tab: (typeof tabs)[number][0];
  status: string;
  tone: "ready" | "working" | "waiting";
  dark?: boolean;
  children: ReactNode;
}) {
  return (
    // A picture for the eye: the section's own words say the same.
    <div className="mock" data-dark={dark || undefined} aria-hidden="true">
      <p className="mock-path">
        All items <ChevronRight /> <span>PAY-2</span>
      </p>
      <div className="mock-title">
        <b>Retry failed card payments</b>
        <span data-tone={tone}>{status}</span>
      </div>
      <ul className="mock-tabs">
        {tabs.map(([name, Icon]) => (
          <li key={name} data-open={name === tab || undefined}>
            <Icon />
            {name}
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}

function Message({
  from,
  name,
  children,
}: {
  from: ReactNode;
  name: string;
  children: ReactNode;
}) {
  return (
    <div className="mock-message">
      {from}
      <p>
        <b>{name}</b>
        {children}
      </p>
    </div>
  );
}

function Passed({ children, note }: { children: ReactNode; note?: string }) {
  return (
    <li>
      <CircleCheck />
      <span>{children}</span>
      {note ? <small>{note}</small> : null}
    </li>
  );
}

export function PlanMock() {
  return (
    <ItemWindow tab="Overview" status="Ready" tone="ready">
      <div className="mock-plan">
        <div className="mock-spec">
          <p className="mock-quiet">
            <b>Specification</b> Revision 3 · Maria Chen
          </p>
          <h4>Intent</h4>
          <p>
            When a card payment fails for a temporary reason, we try again, so
            the order is not lost.
          </p>
          <h4>Behavior</h4>
          <ul>
            <li>Retry up to four times, waiting longer each time.</li>
            <li>
              <mark>Never charge the customer twice.</mark>
            </li>
            <li>After the last attempt, tell the order owner.</li>
          </ul>
        </div>
        <div className="mock-rail">
          <div className="mock-card">
            <p className="mock-card-title">
              Discussion <span data-tone="ready">Resolved</span>
            </p>
            <blockquote>Never charge the customer twice.</blockquote>
            <Message from={<Person id="SR" />} name="Sam Rivera">
              What if the bank answers after our timeout?
            </Message>
            <Message from={<Person id="MC" />} name="Maria Chen">
              We reuse the first payment key. It is in revision 3.
            </Message>
          </div>
          <div className="mock-card">
            <p className="mock-card-title">Review</p>
            <ul className="mock-checks">
              <Passed note="Maria Chen">Product</Passed>
              <Passed note="Dev Patel">Engineering</Passed>
              <Passed note="Sam Rivera">QA</Passed>
            </ul>
          </div>
        </div>
      </div>
    </ItemWindow>
  );
}

type Line = readonly [
  before: number | null,
  after: number | null,
  code: string,
];

const change: readonly Line[] = [
  [18, 18, "export async function capture(order) {"],
  [19, null, "  return bank.charge(order.total);"],
  [null, 19, "  const key = order.paymentKey;"],
  [null, 20, "  return retry(settings.attempts, () =>"],
  [null, 21, "    bank.charge(order.total, { key }),"],
  [null, 22, "  );"],
  [20, 23, "}"],
];

function Diff({ note, after }: { note?: ReactNode; after?: number }) {
  return (
    <div className="mock-diff">
      <p>
        <span>capture.ts</span>
        <span className="mock-added">+4</span>
        <span className="mock-removed">−1</span>
      </p>
      {change.map(([before, now, code]) => (
        <div key={`${before}-${now}`}>
          <code
            data-line={
              before === null ? "added" : now === null ? "removed" : ""
            }
          >
            <i>{before}</i>
            <i>{now}</i>
            {code}
          </code>
          {now !== null && now === after ? note : null}
        </div>
      ))}
    </div>
  );
}

export function BuildMock() {
  return (
    <ItemWindow tab="Workspace" status="3 agents working" tone="working" dark>
      <div className="mock-work">
        <ul className="mock-crew">
          <li data-open>
            <Agent name="Forge" />
            <p>
              Forge<small>Retry failed card payments</small>
            </p>
          </li>
          <li>
            <Agent name="Tester" />
            <p>
              Tester<small>Test late bank answers</small>
            </p>
          </li>
          <li>
            <Agent name="Reviewer" />
            <p>
              Reviewer<small>Look for double charges</small>
            </p>
          </li>
        </ul>
        <div className="mock-talk">
          <p className="mock-mine">Keep the retry limit in the settings.</p>
          <p>
            Moved it there. <b>Tester</b> covers late bank answers and{" "}
            <b>Reviewer</b> looks for double charges.
          </p>
          <p className="mock-command">
            <SquareTerminal /> Ran the payment tests
            <span className="mock-added">41 passed</span>
          </p>
          <p>Next, I open the pull request.</p>
          <p className="mock-input">Message the agent…</p>
        </div>
        <Diff />
      </div>
    </ItemWindow>
  );
}

export function MergeMock() {
  return (
    <ItemWindow tab="Changes" status="Ready for your review" tone="waiting">
      <div className="mock-review">
        <div>
          <p className="mock-pull">
            <span>
              <GitPullRequest /> Open
            </span>
            #318 <Agent name="Forge" /> <b>Forge</b> via Maria
          </p>
          <Diff
            after={21}
            note={
              <div className="mock-card">
                <Message from={<Person id="DP" />} name="Dev Patel">
                  Log each attempt, please.
                </Message>
                <Message from={<Agent name="Forge" />} name="Forge">
                  Done. Each attempt has a log line now.
                </Message>
              </div>
            }
          />
        </div>
        <div className="mock-rail">
          <div className="mock-card">
            <p className="mock-card-title">What was asked</p>
            <p className="mock-asked">
              Retry up to four times. Never charge the customer twice.
            </p>
          </div>
          <div className="mock-card">
            <p className="mock-card-title">
              <GitMerge /> Ready for your approval
            </p>
            <ul className="mock-checks">
              <Passed>Checks passed.</Passed>
              <Passed>Dev Patel approved this change.</Passed>
              <Passed>No conflicts with main.</Passed>
            </ul>
            <span className="mock-button">Approve and merge</span>
          </div>
        </div>
      </div>
    </ItemWindow>
  );
}

/** What a coding agent answers to the prompt beside it. */
export function SetupMock() {
  return (
    <div className="mock-terminal" aria-hidden="true">
      <p className="mock-ask">
        What should we do to set up Lictory in our company?
      </p>
      <p className="mock-quiet">
        Read agents.md and looked at this repository.
      </p>
      <p>
        Your code is on GitHub and its tests run in a container, so start small:
      </p>
      <ol>
        <li>Try it on this laptop. It needs Docker.</li>
        <li>Give an agent one real task.</li>
        <li>If it helps, install it on a Linux server.</li>
      </ol>
      <p>
        For step 3 I need a host name, an email server and who may sign in.
        Start the trial now?
      </p>
      <p className="mock-ask">Yes</p>
      <p>
        Run this in your own terminal. It prints your password, so I should not
        see it:
      </p>
      <p className="mock-added">curl -fsSL …/deploy/try.sh | sh</p>
    </div>
  );
}
