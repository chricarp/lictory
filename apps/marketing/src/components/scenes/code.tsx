import {
  ArrowUpRight,
  Brain,
  ChevronDown,
  CircleCheck,
  CircleStop,
  ClipboardCheck,
  Columns2,
  FileDiff,
  GitMerge,
  GitPullRequest,
  List,
  PanelRight,
  Paperclip,
  Plus,
  Square,
  Terminal,
} from "lucide-react";
import { Agent, Button, Chip, Rail, Still } from "./kit";
import { Bar, By, Title } from "./item";
import { Subagents } from "./crew";
import { Dots } from "@lictory/ui/dots/dots";
import reach from "@lictory/ui/dots/reach.webp";
import reachPhone from "@lictory/ui/dots/reach-phone.webp";
import "./code.css";
const Diff = () => (
  <div className="s-code">
    <div data-k="at">
      <span />
      <span />
      <code>@@ -6,4 +6,7 @@</code>
    </div>
    <div>
      <span>6</span>
      <span>6</span>
      <code>{"  "}const key = payment.id;</code>
    </div>
    <div data-k="del">
      <span>7</span>
      <span />
      <code>- const maxAttempts = 1;</code>
    </div>
    <div data-k="add">
      <span />
      <span>7</span>
      <code>+ const maxAttempts = 3;</code>
    </div>
    <div data-k="add">
      <span />
      <span>8</span>
      <code>+ const delay = 60_000;</code>
    </div>
    <div>
      <span>8</span>
      <span>9</span>
      <code>
        {"  "}for (let n = 1; n &lt;= maxAttempts; n++) {"{"}
      </code>
    </div>
    <div data-k="add">
      <span />
      <span>10</span>
      <code>{"+   "}if (n &gt; 1) await wait(delay);</code>
    </div>
    <div>
      <span>9</span>
      <span>11</span>
      <code>{"    "}const failure = await charge(key);</code>
    </div>
    <div data-k="add">
      <span />
      <span>12</span>
      <code>
        {"+   "}if (n === maxAttempts || !isTemporary(failure)) return failure;
      </code>
    </div>
  </div>
);

const tests = [
  'test("third try succeeds", async () => {',
  '  const bank = fakeBank("busy", "busy", "ok");',
  "  await pay(bank);",
  "  expect(bank.attempts).toBe(3);",
  "  expect(bank.charges).toBe(1);",
  "});",
  "",
  'test("stolen cards fail fast", async () => {',
  '  const bank = fakeBank("stolen");',
  "  const failure = await pay(bank);",
  '  expect(failure).toBe("stolen");',
  "  expect(bank.attempts).toBe(1);",
  "  expect(bank.charges).toBe(0);",
  "});",
];

function Files() {
  return (
    <div className="s-files">
      <div className="s-file">
        <div className="s-row">
          <ChevronDown />
          <code>payments/retry.ts</code>
          <span className="s-end s-num">
            <span>+4</span> <span>−1</span>
          </span>
        </div>
        <Diff />
      </div>
      <div className="s-file">
        <div className="s-row">
          <ChevronDown />
          <code>payments/retry.test.ts</code>
          <span className="s-end s-num">
            <span>+{tests.length}</span>
          </span>
        </div>
        <div className="s-code">
          <div data-k="at">
            <span />
            <span />
            <code>@@ -21,0 +22,{tests.length} @@</code>
          </div>
          {tests.map((line, i) => (
            <div key={i} data-k="add">
              <span />
              <span>{22 + i}</span>
              <code>+ {line}</code>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
export function PullRequest() {
  return (
    <Still name="changes">
      <Rail />
      <div className="s-frame">
        <Bar />
        <Title tone="good" status="Approved, ready to merge" tab="Changes" />
        <div className="s-cols">
          <div className="s-row s-pr">
            <Chip tone="good">
              <GitPullRequest />
              Open
            </Chip>
            <b>#128</b>
            <Agent />
            <By />
          </div>
          <Files />
          <div className="s-side">
            <div className="s-merge">
              <div className="s-mergehead">
                <span className="s-mergeicon">
                  <GitMerge />
                </span>
                <div>
                  <b>Ready to merge</b>
                  <div className="s-quiet s-small">
                    Checks passed, it is approved and it merges cleanly into
                    main.
                  </div>
                </div>
              </div>
              <div className="s-check">
                <CircleCheck />
                Checks passed.
              </div>
              <div className="s-check s-two">
                <CircleCheck />
                <div>
                  Approved at 7a39a21.
                  <div className="s-quiet s-small">By Lena Ortiz.</div>
                </div>
              </div>
              <div className="s-check">
                <CircleCheck />
                No conflicts with main.
              </div>
              <div className="s-mergefoot">
                <span className="s-select">
                  Squash and merge <ChevronDown />
                </span>
                <span className="s-press">
                  <Button look="primary">
                    <GitMerge />
                    Merge
                  </Button>
                  <Dots
                    art={reach}
                    phone={reachPhone}
                    className="s-handpress"
                  />
                </span>
              </div>
            </div>
            <div className="s-acceptance">
              <div className="s-row">
                <ClipboardCheck />
                <b>Acceptance criteria</b>
              </div>
              <ul>
                <li>
                  A card that fails once and then works is charged one time.
                </li>
                <li>After the last try the customer sees “Payment failed”.</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </Still>
  );
}

export function Workspace() {
  return (
    <Still name="workspaceview">
      <Rail />
      <div className="s-frame">
        <Bar />
        <Title
          tone="info"
          status="Forge is working"
          tab="Workspace"
          extra={
            <span className="s-wide">
              <Button>
                <CircleStop />
                Stop all
              </Button>
            </span>
          }
        />
        <div className="s-row s-keep s-wide">
          <Button>Keep open for an hour</Button>
          <span className="s-end s-quiet s-row">
            <ArrowUpRight />
            Open in its own tab
          </span>
        </div>
        <div className="s-cols">
          <div className="s-talk">
            <div className="s-row s-paneltop">
              <span className="s-pick">
                <Agent size={18} />
                Forge
                <ChevronDown />
              </span>
              <List className="s-end s-quiet" />
            </div>
            <div className="s-talkbody">
              <div className="s-you">
                <b>Dev Patel</b>
                Wait one minute between attempts. Test with a fake clock.
              </div>
              <p>
                I’ll use the same payment ID for all three attempts, so the bank
                can’t charge twice.
              </p>
              <div className="s-row s-quiet">
                <Terminal />
                Ran 2 commands
              </div>

              <Subagents />
              <p>
                The delay is in and the tests pass. <b>Reviewer</b> checks the
                charges and <b>Tester</b> tests the third try.
              </p>
              <div className="s-row s-quiet">
                <Brain />
                <span>Waiting on 2 subagents</span>
              </div>
            </div>
            <div className="s-box">
              <span className="s-quiet">
                Message the agent… Use @ to mention files.
              </span>
              <div className="s-row">
                <Paperclip className="s-quiet" />
                <span className="s-stop">
                  <Square />
                </span>
              </div>
            </div>
          </div>
          <div className="s-diffpane">
            <div className="s-row s-paneltop">
              <span className="s-pick">
                <FileDiff />
                Diff
              </span>
              <Plus className="s-quiet" />
              <span className="s-end s-quiet s-row">
                <Columns2 />
                <PanelRight />
              </span>
            </div>
            <div className="s-row s-vs">
              <span className="s-pick">
                Changes
                <ChevronDown />
              </span>
              <span className="s-quiet">vs Automatic</span>
              <span className="s-num">
                <span>+18</span> <span>−1</span>
              </span>
            </div>
            <Files />
          </div>
        </div>
      </div>
    </Still>
  );
}
