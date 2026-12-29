import {
  ArrowUp,
  ArrowUpRight,
  Bell,
  BookOpen,
  Boxes,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Columns3,
  Ellipsis,
  FileCode,
  FileText,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Link2,
  Loader,
  Maximize2,
  MessagesSquare,
  Monitor,
  Square,
  Terminal,
  X,
} from "lucide-react";
import type { ReactNode } from "react";

import { Dots } from "@lictory/ui/dots/dots";
import grip from "@lictory/ui/dots/grip.webp";
import gripPhone from "@lictory/ui/dots/grip-phone.webp";
import place from "@lictory/ui/dots/place.webp";
import placePhone from "@lictory/ui/dots/place-phone.webp";
import reach from "@lictory/ui/dots/reach.webp";
import reachPhone from "@lictory/ui/dots/reach-phone.webp";
import { replaces } from "@lictory/marketing/components/landing/content";

const icons = {
  Work: Columns3,
  Spaces: BookOpen,
  Channels: MessagesSquare,
  Factory: Boxes,
};

function Avatar({
  name,
}: {
  name: "Lena" | "Dev" | "Forge" | "Tester" | "Reviewer";
}) {
  return (
    <span className="avatar" data-name={name}>
      {name[0]}
    </span>
  );
}

export function Deck() {
  const cards = [
    ["Channels", "#payments"],
    [
      "Spaces",
      <span key="book">
        <span className="wide">Payments handbook</span>
        <span className="narrow">Handbook</span>
      </span>,
    ],
    ["Work", "BIL-42"],
    [
      "Factory",
      <span key="status" className="working">
        Working
      </span>,
    ],
  ] as const;
  return (
    <div
      className="deck"
      role="img"
      aria-label="One hand gathers the chat in Channels, the handbook in Spaces, the task in Work and the coding agent in the Factory."
    >
      <Dots art={grip} phone={gripPhone} first />
      {cards.map(([name, detail]) => {
        const Icon = icons[name];
        return (
          <div key={name} className="sheet product-view">
            <div className="row">
              <Icon />
              <b>{name}</b>
              <span className="right quiet">{detail}</span>
            </div>
            {name === "Factory" && (
              <div className="deck-task">
                <b>Retry failed payments</b>
                <div className="row">
                  <Avatar name="Forge" />
                  Forge <span className="quiet wide">· Lead</span>
                </div>
                <div className="row wide">
                  <GitBranch />
                  fix/payment-retries
                </div>
              </div>
            )}
          </div>
        );
      })}
      <Dots art={grip} phone={gripPhone} first className="thumb" />
    </div>
  );
}

function Message({
  who,
  time,
  children,
}: {
  who: "Lena" | "Dev";
  time: string;
  children: ReactNode;
}) {
  return (
    <div className="message">
      <Avatar name={who} />
      <div>
        <div className="row">
          <b>{who === "Lena" ? "Lena Ortiz" : "Dev Patel"}</b>
          <span className="quiet">{time}</span>
        </div>
        {children}
      </div>
    </div>
  );
}

function Board() {
  return (
    <>
      <div className="row wide quiet">
        <b>Board</b> Backlog{" "}
        <span className="right row">
          Sprint 8 <ChevronDown />
        </span>
      </div>
      <div className="lanes">
        {(["Lena", "Dev"] as const).map((person, i) => (
          <div key={person}>
            <div className="working">
              {i === 0 ? "In progress" : "In review"}
            </div>
            <div className="slip">
              <div className="row quiet">
                BIL-{42 + i}
                <span className="right">
                  <Avatar name={person} />
                </span>
              </div>
              <b>{i === 0 ? "Retry failed payments" : "Send a receipt"}</b>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Editors() {
  return (
    <span className="right">
      <Avatar name="Lena" />
      <Avatar name="Dev" />
    </span>
  );
}

function Kit({
  name,
  detail,
  children,
}: {
  name: keyof typeof replaces;
  detail: ReactNode;
  children: ReactNode;
}) {
  const Icon = icons[name];
  return (
    <div className="kit">
      <h3>
        <Icon aria-hidden />
        {name}
        <span aria-hidden className="narrow quiet right">
          {detail}
        </span>
      </h3>
      <p>
        <span>Replaces</span> {replaces[name]}
      </p>
      <div className="kit-view" aria-hidden>
        {children}
      </div>
    </div>
  );
}

export function Products() {
  return (
    <div className="products">
      <Dots art={place} phone={placePhone} />
      <div className="plant product-view">
        <div>
          <h3>
            <Boxes aria-hidden /> Factory
          </h3>
          <span className="working wide quiet">3 agents working</span>
        </div>
        <div
          className="workers"
          role="img"
          aria-label="The lead agent builds the change while a tester and reviewer help."
        >
          {(["Forge", "Tester", "Reviewer"] as const).map((name, i) => (
            <div key={name} className={i === 0 ? "row" : "row wide"}>
              <Avatar name={name} />
              <div>
                <b>{name}</b>
                <div className="quiet">
                  {
                    [
                      "Retry failed payments",
                      "Test a third failure",
                      "Check for double charges",
                    ][i]
                  }
                </div>
              </div>
              <span className="right">
                <Loader />
                <span className="narrow">Working</span>
              </span>
            </div>
          ))}
        </div>
      </div>
      <Dots art={place} phone={placePhone} className="thumb" />
      <div className="kits">
        <Kit name="Work" detail="Backlog · Sprint 8">
          <Board />
        </Kit>
        <Kit name="Spaces" detail={<Editors />}>
          <div className="row quiet wide">
            <BookOpen /> Billing <ChevronRight /> Pages <Editors />
          </div>
          <b className="handbook">Payments handbook</b>
          <p>The bank blocks a card after the fourth attempt.</p>
          <div className="row quiet wide">
            <Link2 />
            Cited in BIL-42
          </div>
        </Kit>
        <Kit name="Channels" detail="Threads · DMs">
          <div className="row">
            <b># payments</b>
            <span className="right quiet wide">
              Direct messages <MessagesSquare />
            </span>
          </div>
          <Message who="Lena" time="9:14">
            Can we retry a failed payment?
          </Message>
          <div className="row quiet wide">
            <Avatar name="Dev" />2 replies in thread <ChevronRight />
          </div>
        </Kit>
      </div>
    </div>
  );
}

function Bar({ children, detail }: { children: ReactNode; detail: ReactNode }) {
  return (
    <div className="row mock-bar">
      {children}
      <span className="right quiet">{detail}</span>
    </div>
  );
}

function Composer({
  thread = false,
  running = false,
}: {
  thread?: boolean;
  running?: boolean;
}) {
  return (
    <div className="row wide composer quiet">
      {thread ? "Reply in thread" : "Message Forge"}
      <span className="right">{running ? <Square /> : <ArrowUp />}</span>
    </div>
  );
}

export function Thread({ done = false }: { done?: boolean }) {
  return (
    <>
      <Bar
        detail={
          <>
            <Bell />
            <span className="wide">Follow</span>
            <X />
          </>
        }
      >
        <b>Thread</b>
        <span className="quiet">/</span>#payments
      </Bar>
      <div className="mock-body">
        <Message who="Lena" time="9:14">
          Some cards fail once and work a minute later. Can we retry
          automatically?
        </Message>
        <div className="reply-count quiet">
          {done ? "2 replies" : "1 reply"}
        </div>
        <Message who="Dev" time="9:21">
          Promoted this to a proposal
          <div className="ticket">
            <div className="row quiet">
              {done ? <CircleCheck className="passed" /> : <CircleDashed />}{" "}
              BIL-42{" "}
              <span className={done ? "right passed" : "right"}>
                {done ? "Done" : "Proposal"}
              </span>
            </div>
            <b>Retry failed payments</b>
          </div>
        </Message>
        {done ? (
          <Message who="Lena" time="14:09">
            Tested it. The second try worked and I was only charged once.
          </Message>
        ) : (
          <Composer thread />
        )}
      </div>
    </>
  );
}

export function Specification() {
  return (
    <>
      <Bar detail="Revision 3">
        <FileText />
        BIL-42 <span className="quiet wide">/</span>
        <b>Specification</b>
      </Bar>
      <div className="mock-columns">
        <div className="mock-body">
          <b className="mock-title">Retry failed payments</b>
          <div className="row wide">
            <Avatar name="Dev" />
            Dev Patel <span className="quiet">· Updated 10:16</span>
          </div>
          <b className="mock-subtitle">Behavior</b>
          <p>
            A payment is tried <del>a few</del> <ins>three</ins> times before it
            fails.
          </p>
          <p className="wide">The customer is charged only once.</p>
          <div className="citation">
            <div className="row">
              <BookOpen />
              <b>Payments handbook</b>
              <span className="right wide quiet">
                Spaces <ArrowUpRight />
              </span>
            </div>
            The bank blocks a card after the fourth attempt.
          </div>
        </div>
        <div className="mock-body">
          <b className="wide">Discussion</b>
          <Message who="Lena" time="QA">
            How many is a few?
          </Message>
          <div className="wide">
            <Message who="Dev" time="Engineering">
              Three. That keeps us below the bank’s limit.
            </Message>
          </div>
          <div className="row wide quiet">
            <CheckCheck />
            Resolved in revision 3
          </div>
          <b className="mock-subtitle">Approvals · Revision 3</b>
          {(["Dev", "Lena"] as const).map((name) => (
            <div key={name} className="row review">
              <Avatar name={name} />
              {name === "Dev" ? "Engineering" : "QA"}
              <span className="right passed">
                <CircleCheck />
                Approved
              </span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

export function Forge() {
  return (
    <>
      <Bar
        detail={
          <>
            BIL-42 <Ellipsis />
          </>
        }
      >
        <Avatar name="Forge" />
        <b>Forge</b>
      </Bar>
      <div className="mock-body">
        <div className="row quiet">
          <Monitor />
          studio-01<span className="right">2 helpers</span>
        </div>
        <p className="wide">
          I’ll use the same payment ID for all three attempts.
        </p>
        <div className="row wide quiet">
          <Terminal />
          Ran 2 commands
        </div>
        <div className="helpers">
          <div className="row">
            <Avatar name="Tester" />
            Tester <span className="quiet">Test the third failure</span>
          </div>
          <div className="row">
            <Avatar name="Reviewer" />
            Reviewer <span className="quiet">Check for double charges</span>
          </div>
        </div>
        <div className="row">
          <b>Forge</b> <span className="quiet">11:02</span>
        </div>
        <p>Should I retry if the card is reported stolen?</p>
        <div className="mock-answer">No. Only retry temporary failures.</div>
        <Composer />
      </div>
    </>
  );
}

export function PullRequest() {
  return (
    <>
      <Bar detail="#128">
        <GitPullRequest />
        <b>Retry failed payments</b>
      </Bar>
      <div className="mock-columns">
        <div className="mock-body">
          <div className="row wide">
            <b>Changes</b>
            <span className="quiet">1 file</span>
            <span className="right passed">
              +1 <span className="removed">−1</span>
            </span>
          </div>
          <div className="diff">
            <div className="row">
              <FileCode />
              payments/retry.ts
            </div>
            <code className="wide">
              {"export async function charge(card) {"}
            </code>
            <code className="removed">− const maxAttempts = 1</code>
            <code className="passed">
              + const maxAttempts = <strong>3</strong>
            </code>
            <code className="wide">
              {"  return capture(card, { maxAttempts })"}
            </code>
            <code className="wide">{"}"}</code>
          </div>
        </div>
        <div className="mock-body">
          <div className="row">
            <FileText />
            <b>BIL-42</b>
            <span className="quiet">· Revision 3</span>
          </div>
          <p>
            A payment is tried <ins>three</ins> times before it fails.
          </p>
          <div className="row passed">
            <CircleCheck />
            Checks passed
          </div>
          <div className="merge-button">
            <GitMerge /> Merge
            <Dots art={reach} phone={reachPhone} />
          </div>
        </div>
      </div>
    </>
  );
}

export function Workspace() {
  return (
    <div
      className="workspace product-view"
      role="img"
      aria-label="Dev asks Forge to wait one minute between payment attempts. Forge updates the code and runs tests while two helpers check the change."
    >
      <Bar detail={<span className="working">Working</span>}>
        <b>BIL-42</b>
        <span className="wide"> / Retry failed payments</span>
      </Bar>
      <div className="row wide tabs quiet">
        Overview <span>Activity</span>
        <span>Changes</span>
        <b>Workspace</b>
        <span className="right">
          <Monitor />
          studio-01
        </span>
      </div>
      <div className="mock-columns">
        <div className="mock-body">
          <div className="row">
            <Avatar name="Forge" />
            <b>Forge</b>
            <span className="quiet wide">Lead</span>
            <span className="right quiet">
              11:08 <Maximize2 className="wide" />
            </span>
          </div>
          <p>How long should I wait between attempts?</p>
          <div className="mock-answer">One minute. Test with a fake clock.</div>
          <div className="row wide">
            <CircleCheck className="passed" />
            Updated payments/retry.ts<span className="right passed">+2</span>
          </div>
          <div className="row">
            <Terminal />
            Running retry tests<span className="right quiet">12s</span>
          </div>
          <div className="console">
            <div className="row">$ bun test retry.test.ts</div>
            <div className="row">
              <Check />
              Stops after three attempts
            </div>
            <div className="row">
              <Loader />
              Waits one minute
            </div>
          </div>
          <Composer running />
        </div>
        <div className="mock-body wide">
          <div className="row">
            <b>Changes</b>
            <span className="right quiet">2 files</span>
          </div>
          <div className="diff">
            <div className="row">
              <FileCode />
              payments/retry.ts<span className="right passed">+2</span>
            </div>
            <code className="passed">+ const delay = 60_000</code>
            <code className="passed">+ await wait(delay)</code>
          </div>
          <div className="row">
            <FileCode />
            payments/retry.test.ts <span className="right passed">+14</span>
          </div>
          <div className="row">
            <Avatar name="Tester" />
            <b>Tester</b>
            <span className="quiet">Checking the delay</span>
            <span className="right">
              <Loader />
            </span>
          </div>
          <div className="row">
            <Avatar name="Reviewer" />
            <b>Reviewer</b>
            <span className="quiet">Checking charges</span>
            <span className="right">
              <Loader />
            </span>
          </div>
          <div className="row budget">
            <b>Budget</b>
            <span className="right">$3.20 of $10</span>
          </div>
          <div className="meter" />
        </div>
      </div>
    </div>
  );
}
