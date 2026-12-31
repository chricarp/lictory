import {
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitPullRequest,
  Inbox,
} from "lucide-react";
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
          <ChevronLeft />
          <ChevronRight />
          <b>
            Inbox<span> · Northwind · Lictory</span>
          </b>
        </div>
        <Still name="inbox">
          <Rail inbox />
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
                <b>Reviews</b>1
              </div>
              <div className="s-row s-inbox-item">
                <GitPullRequest />
                <div>
                  <code>BIL-41</code> Send a receipt
                  <div className="s-small">
                    Review requested{" "}
                    <span className="s-quiet">· Lena Ortiz</span>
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
          <b>Forge asks: {question}</b>
          <p>Retry failed payments</p>
        </div>
      </div>
    </div>
  );
}
