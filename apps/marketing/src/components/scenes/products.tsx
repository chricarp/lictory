import {
  Bookmark,
  BookOpen,
  FileText,
  Hash,
  Boxes,
  Columns3,
  GitBranch,
  MessagesSquare,
  Server,
} from "lucide-react";
import { Dots } from "@lictory/ui/dots/dots";
import grip from "@lictory/ui/dots/grip.webp";
import gripPhone from "@lictory/ui/dots/grip-phone.webp";
import place from "@lictory/ui/dots/place.webp";
import placePhone from "@lictory/ui/dots/place-phone.webp";
import { replaces } from "@lictory/marketing/components/landing/content";
import { Agent } from "./kit";
import { tasks } from "./crew";
import { Channel } from "./channels";
import { Board, Space } from "./tools";
import "./products.css";

const sheets = [
  ["Channels", MessagesSquare, "payments"],
  ["Spaces", BookOpen, "Payments handbook"],
  ["Work", Columns3, "BIL-42"],
  ["Factory", Boxes, "Working"],
] as const;

export function Deck() {
  return (
    <div
      className="deck"
      role="img"
      aria-label="One hand holds #payments, the payments handbook, BIL-42 and Forge working on the retry limit."
    >
      <Dots art={grip} phone={gripPhone} first />
      {sheets.map(([name, Icon, detail]) => (
        <div key={name} className="sheet product-view">
          <div className="scene s-sheet">
            <div className="s-bar">
              <Icon />
              <b>{name}</b>
              <span className="s-row s-quiet s-end">
                {name === "Factory" && <i className="s-dot" data-tone="info" />}
                {name === "Work" && (
                  <span className="s-type">
                    <Bookmark />
                  </span>
                )}
                {name === "Spaces" && <FileText />}
                {name === "Channels" && <Hash />}
                {name === "Work" ? <code>{detail}</code> : detail}
              </span>
            </div>
            {name === "Factory" && (
              <div className="s-job">
                <b>Retry failed payments</b>
                <div className="s-row">
                  <Agent />
                  <b>Forge</b>
                  <span className="s-quiet">via Dev</span>
                </div>
                <div className="s-row s-quiet">
                  <Server />
                  studio-01
                </div>
                <div className="s-row s-quiet">
                  <GitBranch />
                  <code>lictory/bil-42</code>
                </div>
              </div>
            )}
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
