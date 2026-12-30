import {
  Bookmark,
  BookOpen,
  Server,
  Hash,
  Boxes,
  Columns3,
  Loader,
  MessagesSquare,
  SquareTerminal,
} from "lucide-react";
import { Dots } from "@lictory/ui/dots/dots";
import grip from "@lictory/ui/dots/grip.webp";
import gripPhone from "@lictory/ui/dots/grip-phone.webp";
import place from "@lictory/ui/dots/place.webp";
import placePhone from "@lictory/ui/dots/place-phone.webp";
import { replaces } from "@lictory/marketing/components/landing/content";
import { Agent, Avatar } from "./kit";
import { tasks } from "./crew";
import { Channel } from "./channels";
import { Board, Space } from "./tools";
import "./products.css";

const sheets = [
  {
    name: "Channels",
    Icon: MessagesSquare,
    detail: (
      <>
        <Hash />
        payments
      </>
    ),
    content: (
      <>
        <Avatar name="Lena" size={20} />
        <b>Lena Ortiz</b> Can we retry automatically?
      </>
    ),
  },
  {
    name: "Spaces",
    Icon: BookOpen,
    detail: "Payments handbook",
    content: (
      <>
        <b>Retries</b> The fourth try blocks the card.
      </>
    ),
  },
  {
    name: "Work",
    Icon: Columns3,
    detail: (
      <>
        <Loader />
        In Progress
      </>
    ),
    content: (
      <>
        <span className="s-type">
          <Bookmark />
        </span>
        <code>BIL-42</code> <b>Retry failed payments</b>
      </>
    ),
  },
  {
    name: "Factory",
    Icon: Boxes,
    detail: (
      <>
        <i className="s-dot" data-tone="info" />
        Working
      </>
    ),
    content: (
      <div className="s-job">
        <div className="s-row">
          <Agent size={24} />
          <b>Forge</b>
          <span className="s-quiet">via Dev</span>
          <span className="s-row s-end">
            <Server />
            studio-01
          </span>
        </div>
        <div className="s-row">
          <SquareTerminal />
          <code>$ bun test retry</code>
          <span className="s-quiet s-small">exit 0</span>
        </div>
        {(["Reviewer", "Tester"] as const).map((name) => (
          <div className="s-row" key={name}>
            <Agent name={name} />
            <span>
              <span className="s-quiet">Handed to </span>
              <b>{name}</b>
            </span>
          </div>
        ))}
      </div>
    ),
  },
];

export function Deck() {
  return (
    <div
      className="deck"
      role="img"
      aria-label="Lena asks #payments about retries. The handbook gives the bank’s limit. Forge runs tests for BIL-42 with Reviewer and Tester."
    >
      <Dots art={grip} phone={gripPhone} first />
      {sheets.map(({ name, Icon, detail, content }) => (
        <div key={name} className="sheet product-view">
          <div className="scene s-sheet">
            <div className="s-bar">
              <Icon />
              <b>{name}</b>
              <span className="s-row s-quiet s-end">{detail}</span>
            </div>
            <div className="s-row s-strip">{content}</div>
          </div>
        </div>
      ))}
      <Dots art={grip} phone={gripPhone} first className="thumb" />
    </div>
  );
}

const kits = [
  [
    "Work",
    Columns3,
    Board,
    "Forge is working on BIL-42. Its specification is ready.",
  ],
  [
    "Spaces",
    BookOpen,
    Space,
    "The payments handbook says the bank blocks a card after the fourth attempt.",
  ],
  [
    "Channels",
    MessagesSquare,
    Channel,
    "Lena asks #payments about automatic retries. There is one reply.",
  ],
] as const;

export function Products() {
  return (
    <div className="products">
      <Dots art={place} phone={placePhone} />
      <div className="plant product-view">
        <h3>
          <Boxes aria-hidden /> Factory
        </h3>
        <div
          className="s-crew workers"
          role="img"
          aria-label="Forge works on payment retries. Reviewer checks for double charges and Tester tests the third failure."
        >
          {(["Forge", "Reviewer", "Tester"] as const).map((name) => (
            <div className="s-row" key={name}>
              <Agent name={name} size={28} />
              <div>
                <b>{name}</b>
                <div className="s-quiet">{tasks[name]}</div>
              </div>
              <span className="s-row s-end">
                <i className="s-dot" data-tone="info" />
                Working
              </span>
            </div>
          ))}
        </div>
      </div>
      <Dots art={place} phone={placePhone} className="thumb" />
      <div className="kits">
        {kits.map(([name, Icon, Picture, label]) => (
          <div className="kit" key={name}>
            <h3>
              <Icon aria-hidden />
              {name}
            </h3>
            <p>
              <span>Replaces</span> {replaces[name]}
            </p>
            <div className="kit-view" role="img" aria-label={label}>
              <Picture />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
