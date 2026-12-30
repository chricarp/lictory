import {
  CirclePlay,
  Hand,
  MessageCircleQuestionMark,
  MessageSquareReply,
  Paperclip,
  Send,
  SendHorizontal,
  SquareTerminal,
  X,
} from "lucide-react";
import type { ComponentProps } from "react";
import { Agent, Button, Part as KitPart, Scene, type Steps } from "./kit";
import { Bar, By, Session, Title, question } from "./item";
import { Subagents } from "./crew";
import "./forge.css";

const asked = 1,
  typing = 2,
  answered = 3,
  resumed = 4;
const steps: Steps = [[1730], [1630], [500, "send"], [1160]];
const Part = (props: Omit<ComponentProps<typeof KitPart>, "last">) => (
  <KitPart {...props} last={resumed} />
);
const answer = "No. Only retry temporary failures.";

export function ForgeTag() {
  return (
    <>
      <span className="s-swap">
        <Part until={asked}>
          <CirclePlay />
        </Part>
        <Part from={asked} until={answered}>
          <Hand />
        </Part>
        <Part from={answered}>
          <CirclePlay />
        </Part>
      </span>
      <code>BIL-42</code>
      <span className="s-swap">
        <Part until={asked}>In progress</Part>
        <Part from={asked} until={answered}>
          Waiting on you
        </Part>
        <Part from={answered}>In progress</Part>
      </span>
    </>
  );
}

function Waiting() {
  return (
    <Part
      as="div"
      from={asked}
      until={answered}
      className="s-waiting"
      data-slide
    >
      <div className="s-row s-hand">
        <Hand />
        Waiting on you
      </div>
      <div className="s-askcard">
        <div className="s-askhead">
          <span className="s-qicon">
            <MessageCircleQuestionMark />
          </span>
          <div>
            <b>{question}</b>
            <div className="s-row s-small">
              <Agent size={16} />
              <By />
            </div>
          </div>
        </div>
        <p>
          The bank answers “stolen” for these. The specification doesn’t mention
          them.
        </p>
        <div className="s-answer">
          <span data-type={typing} data-text={answer} />
        </div>
        <div className="s-row">
          <Button look="primary" press="send">
            <Send />
            Send answer
          </Button>
          <Button>
            <X />
            Dismiss
          </Button>
        </div>
      </div>
    </Part>
  );
}

function Test() {
  return (
    <div className="s-line s-small s-quiet">
      <SquareTerminal />
      <code>$ bun test retry</code>
      <span className="s-end">exit 0</span>
    </div>
  );
}

export function Forge() {
  return (
    <Scene name="forge" steps={steps}>
      <Bar back />
      <Title
        tone="info"
        tab="Activity"
        status={
          <span className="s-swap">
            <Part until={asked}>Forge is working</Part>
            <Part from={asked} until={answered}>
              Forge asks you something
            </Part>
            <Part from={answered}>Forge is working</Part>
          </span>
        }
      />
      <Session />
      <div className="s-transcript">
        <div className="s-log">
          <div className="s-earlier">
            <div className="s-you">
              <b>Dev Patel</b>
              Wait one minute between attempts. Test with a fake clock.
            </div>
            <div className="s-line">
              <Agent />
              I’ll use the same payment ID for all three attempts, so the bank
              can’t charge twice.
            </div>
            <div className="s-line s-small s-quiet">
              <SquareTerminal />
              <code>$ cat payments/retry.ts</code>
              <span className="s-end">exit 0</span>
            </div>
          </div>
          <Subagents />
          <Test />
          <div className="s-line">
            <Agent />
            The specification leaves one case open.
          </div>
        </div>
      </div>
      <div className="s-reply">
        <div className="s-log">
          <Part as="div" from={answered} className="s-record" data-payoff>
            <div className="s-line">
              <MessageCircleQuestionMark />
              <div>
                Forge asked <b>{question}</b>
              </div>
            </div>
            <div className="s-line s-decision-line">
              <MessageSquareReply />
              <div>
                <b>Dev Patel</b> answered
                <strong>{answer}</strong>
              </div>
            </div>
          </Part>
          <Part as="div" from={resumed} className="s-record">
            <div className="s-line">
              <Agent />A stolen card now fails right away. I added a test for
              it.
            </div>
            <Test />
          </Part>
        </div>
        <div className="s-box s-quiet">
          Steer Forge…
          <div className="s-row">
            <Paperclip />
            <span className="s-send">
              <SendHorizontal />
            </span>
          </div>
        </div>
        <Waiting />
      </div>
    </Scene>
  );
}
