"use client";

import type { ReactNode } from "react";
import { Check as CheckIcon } from "lucide-react";

import { Stage } from "@lictory/marketing/vendor/stageshow/stage";
import type { Layout } from "@lictory/marketing/vendor/stageshow/looks";
import { Window } from "@lictory/marketing/vendor/stageshow/window";
import { Avatar } from "@lictory/marketing/vendor/stageshow/parts/Avatar";
import { Facepile } from "@lictory/marketing/vendor/stageshow/parts/Facepile";
import { useSiteTheme } from "@lictory/marketing/components/landing/scenes/scene-frame";
import "./delivery-scenes.css";

/*
 * Two stills of one project's delivery, one per card. Each is the product
 * window pinned a gutter in from the top and sides of its card, running off
 * the bottom. Real strings: the delivery items that came from revision 13,
 * the columns or the Definition of Done checks. Everything else is filler.
 */

function Story({ id, title }: { id: string; title: string }) {
  return (
    <div className="dl-card">
      <div className="dl-card-title">{title}</div>
      <div className="dl-card-meta">
        <span className="dl-id">{id}</span>
        <span className="dl-from">Revision 13</span>
      </div>
    </div>
  );
}

function Board({ layout }: { layout: Layout }) {
  const wide = layout === "wide";
  return (
    <Window
      title="Payments board"
      toolbar={
        <Facepile
          names={["Theo Martin", "Priya Shah", "Jonas Weber"]}
          size={20}
        />
      }
      className="dl-window"
    >
      <div className="dl-board" data-columns={wide ? 3 : 2}>
        <div className="dl-column">
          <div className="dl-column-head">
            Backlog <span>2</span>
          </div>
          <Story id="PAY-145" title="Add timeout scenarios to tests" />
          <Story id="PAY-146" title="Log every retry attempt" />
        </div>
        <div className="dl-column">
          <div className="dl-column-head">
            Started <span>2</span>
          </div>
          <Story id="PAY-143" title="Cap retries at three attempts" />
          <Story id="PAY-144" title="Reject retries after settlement" />
        </div>
        {wide ? (
          <div className="dl-column">
            <div className="dl-column-head">
              Done <span>3</span>
            </div>
            <div className="dl-card">
              <div className="dl-card-title">
                Show the retry count on receipts
              </div>
              <div className="dl-card-meta">
                <span className="dl-id">PAY-139</span>
                <Avatar plain size={16} />
              </div>
            </div>
            <div className="dl-card">
              <div className="dl-card-title">Document the retry limit</div>
              <div className="dl-card-meta">
                <span className="dl-id">PAY-137</span>
                <Avatar plain size={16} />
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </Window>
  );
}

// The same board's PAY-139, done: its Definition of Done read the evidence,
// not an agent's report
const DONE_CHECKS = [
  { check: "Pull request merged", evidence: "#212" },
  { check: "Required checks passed", evidence: "build · test" },
  { check: "Reviewer agent approved", evidence: "a1f9c2e" },
  { check: "Acceptance criteria verified", evidence: "Priya Shah" },
] as const;

function Done({ layout }: { layout: Layout }) {
  const wide = layout === "wide";
  return (
    <Window
      title="Definition of Done"
      toolbar={<span className="dl-project">PAY-139</span>}
      className="dl-window"
    >
      <div className="dl-checks">
        <div className="dl-checks-head">
          <span>Show the retry count on receipts</span>
          <span className="dl-checks-count">4 of 4 passed</span>
        </div>
        {DONE_CHECKS.map(({ check, evidence }) => (
          <div key={check} className="dl-checks-row">
            <span className="dl-done">
              <CheckIcon />
            </span>
            <span className="dl-checks-title">{check}</span>
            {wide ? <span className="dl-key">{evidence}</span> : null}
          </div>
        ))}
        <div className="dl-checks-foot">
          <span className="dl-status">Done · Delivered revision 13</span>
        </div>
      </div>
    </Window>
  );
}

function DeliveryStill({
  label,
  children,
}: {
  label: string;
  children: (layout: Layout) => ReactNode;
}) {
  const theme = useSiteTheme();
  return (
    <div role="img" aria-label={label} className="delivery-still">
      <Stage
        width={560}
        height={250}
        compact={{ below: 520, width: 358, height: 230 }}
        theme={theme}
        className="lx dl"
      >
        {(_s, _rect, layout) => children(layout)}
      </Stage>
    </div>
  );
}

export function BoardStill() {
  return (
    <DeliveryStill label="A Lictory board for payments. Its stories and tasks show that they came from revision 13 of the specification.">
      {(layout) => <Board layout={layout} />}
    </DeliveryStill>
  );
}

export function DoneStill() {
  return (
    <DeliveryStill label="PAY-139, Show the retry count on receipts, is done: its pull request merged, required checks passed, the reviewer agent approved and Priya Shah verified the acceptance criteria. Revision 13 is delivered.">
      {(layout) => <Done layout={layout} />}
    </DeliveryStill>
  );
}
