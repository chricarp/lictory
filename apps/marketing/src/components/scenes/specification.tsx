import {
  Bell,
  Bookmark,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDot,
  Ellipsis,
  FileDiff,
  GitCompareArrows,
  House,
  Inbox,
  LayoutList,
  MessageSquare,
  PanelLeftOpen,
  PanelRight,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Server,
  X,
} from "lucide-react";
import type { ComponentProps } from "react";

import {
  Avatar,
  Button,
  Chip,
  Part as KitPart,
  Scene,
  type Steps,
} from "@lictory/marketing/components/scenes/kit";

// The review of BIL-42's specification: Lena asks how many "a few" is and
// suggests three, Dev accepts and approves the new revision, and Lena's
// approval makes it ready. The words and the order are the app's.

const suggested = 2;
const accepted = 3;
const resolved = 4;
const approved = 5;
const ready = 6;

const steps: Steps = [
  [1100],
  [1400],
  [2700, "accept"],
  [1400, "resolve"],
  [800, "approve"],
  [1700],
];
/** On a phone the discussions are a sheet over the text: Dev opens it first. */
const phoneSteps: Steps = [
  [1100, "passage"],
  [1900],
  [2700, "accept"],
  [1400, "resolve"],
  [900, "approve"],
  [1700],
];

const Part = (props: Omit<ComponentProps<typeof KitPart>, "last">) => (
  <KitPart {...props} last={ready} />
);

/** The current revision's number. */
function Revision() {
  return (
    <span className="s-swap">
      <Part until={accepted}>2</Part>
      <Part from={accepted}>3</Part>
    </span>
  );
}

function Rail() {
  return (
    <div className="s-rail">
      <span className="s-logo">N</span>
      <PanelLeftOpen />
      <span className="s-new">
        <Plus />
      </span>
      <Search />
      <hr />
      <House />
      <Inbox />
      <hr />
      <span className="s-project">BIL</span>
      <hr />
      <Bot />
      <Server />
      <Avatar name="Dev" size={26} />
    </div>
  );
}

function Bar() {
  return (
    <div className="s-bar">
      <ChevronLeft className="s-phone" />
      <span className="s-quiet s-wide">All items</span>
      <ChevronRight className="s-wide s-quiet" />
      <span className="s-type">
        <Bookmark />
      </span>
      <code>BIL-42</code>
      <span className="s-end">
        <span className="s-tool" data-pressed>
          <MessageSquare data-moves />
          <span className="s-swap">
            <Part until={resolved}>
              1<span className="s-wide"> discussion</span>
              <i className="s-dot" data-tone="danger" />
            </Part>
            <Part from={resolved} className="s-wide">
              Discussions
            </Part>
          </span>
        </span>
        <span className="s-tool s-wide">
          <GitCompareArrows />
          Compare revisions
        </span>
        <span className="s-tool s-wide">
          <Bell />
          Watching
        </span>
        <span className="s-tool">
          <Ellipsis />
        </span>
        <span className="s-tool s-wide">
          <PanelRight />
          Review & details
        </span>
      </span>
    </div>
  );
}

const stages = ["Draft", "In refinement", "In review", "Ready", "Delivery"];

function Decision() {
  return (
    <div className="s-decision">
      <i className="s-back s-tray" data-grows />
      <div className="s-card">
        <i className="s-back" data-grows />
        <div className="s-stack">
          <Part as="div" until={approved} className="s-ask">
            <div className="s-card-title">
              <i className="s-dot" data-tone="warning" />
              Your Engineering review is requested
            </div>
            <div className="s-row s-under">
              <Button look="primary" press="approve">
                <Check />
                <span>
                  Approve revision <Revision />
                </span>
              </Button>
              <Button>Request changes</Button>
            </div>
          </Part>
          <Part as="div" from={approved} until={ready} className="s-ask">
            <div className="s-card-title">
              <i className="s-dot" data-tone="plain" />
              Review the current specification
              <span className="s-end">
                <Button>Review & checks</Button>
              </span>
            </div>
            <div className="s-under">
              Waiting on QA to approve this revision.
            </div>
          </Part>
          <Part as="div" from={ready} className="s-ask">
            <div className="s-card-title">
              <i className="s-dot" data-tone="good" />
              Ready for delivery
            </div>
            <div className="s-under s-quiet">
              Delivery starts when a person accepts it.
            </div>
          </Part>
        </div>
        <div className="s-under s-row s-facts" data-moves>
          <span className="s-quiet">Spec</span>
          <span className="s-swap">
            <Part until={resolved}>
              <Chip>2/4 checks</Chip>
            </Part>
            <Part from={resolved} until={ready}>
              <Chip>3/4 checks</Chip>
            </Part>
            <Part from={ready}>
              <Chip tone="good">4/4 checks</Chip>
            </Part>
          </span>
          <span className="s-swap">
            <Part until={approved}>
              <Chip>0/2 approved</Chip>
            </Part>
            <Part from={approved} until={ready}>
              <Chip>1/2 approved</Chip>
            </Part>
            <Part from={ready}>
              <Chip tone="good">2/2 approved</Chip>
            </Part>
          </span>
          <Part until={resolved}>
            <Chip tone="danger">1 blocking discussion</Chip>
          </Part>
        </div>
        <div className="s-under s-row s-stages" data-moves>
          {stages.map((stage, i) => (
            <span
              key={stage}
              data-stage={i < 2 ? "past" : ["now", "next", "later"][i - 2]}
            >
              {i > 0 && <hr />}
              <span className="s-mark">
                <Check />
                <i />
              </span>
              {stage}
            </span>
          ))}
        </div>
      </div>
      <Part as="div" from={ready} className="s-card-foot">
        <Button look="primary">Accept revision 3 for delivery</Button>
      </Part>
    </div>
  );
}

function Text() {
  return (
    <div className="s-text" data-moves>
      <div className="s-row s-text-bar">
        <b>Specification</b>
        <span className="s-quiet">
          Revision <Revision /> · Dev Patel · just now
        </span>
        <Part until={ready} className="s-end s-quiet s-row">
          <Pencil /> Edit
        </Part>
      </div>
      <b className="s-heading">Behavior</b>
      <p>
        A payment is tried{" "}
        <span className="s-passage" data-press="passage">
          <span className="s-swap">
            <Part until={accepted}>a few</Part>
            <Part from={accepted}>three</Part>
          </span>{" "}
          <span data-moves>times</span>
        </span>{" "}
        <span data-moves>before it fails.</span>
      </p>
      <p>The customer is charged only once.</p>
      <div className="s-criteria">
        <b className="s-heading">Acceptance criteria</b>
        <ul>
          <li>A card that fails once and then works is charged one time.</li>
          <li>After the last try the customer sees “Payment failed”.</li>
        </ul>
      </div>
    </div>
  );
}

function Discussions() {
  return (
    <div className="s-panel">
      <div className="s-row s-panel-bar">
        <b>Discussions</b>
        <span className="s-swap s-quiet">
          <Part until={resolved}>1 open</Part>
          <Part from={resolved}>0 open</Part>
        </span>
        <Part until={resolved} className="s-row">
          <i className="s-dot" data-tone="danger" />1 blocking
        </Part>
        <X className="s-end s-quiet" />
      </div>
      <div className="s-panel-body">
        <Part
          as="div"
          from={suggested}
          until={accepted}
          className="s-suggestion"
        >
          <b className="s-quiet s-label">1 suggested change</b>
          <div className="s-thread">
            <div className="s-row s-by">
              <Avatar name="Lena" size={16} />
              <b>Lena Ortiz</b>
              <span className="s-quiet">suggests · just now</span>
            </div>
            <p>The bank blocks a card after the fourth attempt.</p>
            <div className="s-diff">
              <div data-line="removed">
                A payment is tried <del>a few</del> times before it fails.
              </div>
              <div data-line="added">
                A payment is tried <ins>three</ins> times before it fails.
              </div>
            </div>
            <div className="s-row">
              <Button look="primary" press="accept">
                <Check />
                Accept
              </Button>
              <Button>
                <X />
                Reject
              </Button>
            </div>
          </div>
        </Part>
        <div className="s-composer" data-moves>
          Start a discussion…
        </div>
        <Part as="div" from={resolved} className="s-quiet">
          No open discussions.
          <div className="s-row s-toggle">
            <ChevronDown />
            Hide 1 resolved
          </div>
        </Part>
        <div className="s-thread s-question" data-moves>
          <i className="s-back" data-grows />
          <div className="s-row s-by">
            <span className="s-swap">
              <Part until={resolved}>
                <Chip tone="danger">
                  <CircleAlert />
                  Blocking
                </Chip>
              </Part>
              <Part from={resolved}>
                <Chip tone="good">
                  <CircleCheck />
                  Resolved
                </Chip>
              </Part>
            </span>
            <span className="s-quiet">Behavior</span>
            <span className="s-end s-swap">
              <Part until={resolved}>
                <Button look="ghost" press="resolve">
                  <CircleCheck />
                  Resolve
                </Button>
              </Part>
              <Part from={resolved}>
                <Button look="ghost">
                  <RotateCcw />
                  Reopen
                </Button>
              </Part>
            </span>
          </div>
          <Part as="div" from={accepted} className="s-changed">
            The quoted text changed since revision 2
          </Part>
          <div data-moves>
            <div className="s-quote">a few times</div>
            <div className="s-message">
              <Avatar name="Lena" />
              <div>
                <div className="s-by">
                  <b>Lena Ortiz</b>{" "}
                  <span className="s-quiet">just now · revision 2</span>
                </div>
                How many is a few?
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The label on the view: the item, and what it is at. */
export function SpecificationTag() {
  return (
    <>
      <span className="s-swap">
        <Part until={ready}>
          <CircleDot />
        </Part>
        <Part from={ready}>
          <CircleCheck />
        </Part>
      </span>
      <code>BIL-42</code>
      <span className="s-swap">
        <Part until={ready}>In review</Part>
        <Part from={ready}>Ready</Part>
      </span>
    </>
  );
}

export function SpecificationScene() {
  return (
    <Scene name="specification" steps={steps} phoneSteps={phoneSteps}>
      <Rail />
      <div className="s-frame">
        <Bar />
        <div className="s-page">
          <div className="s-title">
            <b>Retry failed payments</b>
            <span className="s-end s-row">
              <i className="s-dot" />
              <span className="s-swap">
                <Part until={ready}>In review</Part>
                <Part from={ready}>Specification ready</Part>
              </span>
            </span>
          </div>
          <div className="s-tabs">
            <span data-selected>
              <LayoutList />
              Overview
            </span>
            <span>
              <Bot />
              Activity
            </span>
            <span>
              <FileDiff />
              Changes
            </span>
          </div>
          <div className="s-document">
            <Decision />
            <Text />
          </div>
        </div>
        <Discussions />
        <Part from={accepted} until={resolved} className="s-toast">
          <CircleCheck />
          Suggestion accepted as revision 3
          <X />
        </Part>
      </div>
    </Scene>
  );
}
