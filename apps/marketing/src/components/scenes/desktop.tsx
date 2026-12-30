import { Bell, ChevronDown, CircleCheck, Inbox } from "lucide-react";
import { Agent, Button, Rail, Still } from "./kit";
import { question } from "./item";
import "./desktop.css";

export function DesktopWindow() {
  return (
    <div
      className="desktop-window"
      role="img"
      aria-label="Lictory’s desktop Inbox and a notification from Forge asking whether to retry a card reported stolen."
    >
      <div className="product-view">
        <div className="desktop-bar">
          <i />
          <i />
          <i />
          <span>lictory.example.com</span>
        </div>
        <Still name="inbox">
          <Rail />
          <div className="s-frame">
            <div className="s-bar">
              <Inbox />
              <b>Inbox</b>
              <span className="s-tool" data-pressed>
                Waiting on you <span className="s-quiet">2</span>
              </span>
              <span className="s-quiet">Updates</span>
            </div>
            <div className="s-inbox-list">
              <div className="s-row s-quiet">
                <b>Agents waiting on you</b>1
              </div>
              <div className="s-row s-inbox-item">
                <Agent size={22} />
                <div>
                  <code>BIL-42</code> <b>{question}</b>
                  <div className="s-small">
                    Question{" "}
                    <span className="s-quiet">
                      · Retry failed payments · Forge · via Dev
                    </span>
                  </div>
                </div>
                <Button>
                  Answer
                  <ChevronDown />
                </Button>
              </div>
              <div className="s-row s-quiet">
                <b>Your work</b>1
              </div>
              <div className="s-row s-inbox-item">
                <CircleCheck />
                <div>
                  <code>BIL-42</code> Retry failed payments
                  <div className="s-small">
                    Ready for delivery{" "}
                    <span className="s-quiet">· 4/4 checks pass</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </Still>
      </div>
      <div className="product-view desktop-notice">
        <Bell />
        <div>
          <b>Forge has a question</b>
          <p>{question}</p>
        </div>
      </div>
    </div>
  );
}
