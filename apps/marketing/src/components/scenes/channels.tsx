import {
  X,
  Bell,
  Bold,
  CircleCheck,
  CircleDashed,
  Code,
  Hash,
  Italic,
  Link2,
  Pilcrow,
  Plus,
  SendHorizontal,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { Avatar, Button, Still, type Person } from "./kit";
import "./channels.css";

function Message({
  name,
  time,
  children,
}: {
  name: Person;
  time: string;
  children: ReactNode;
}) {
  return (
    <div className="s-msg">
      <Avatar name={name} size={36} />
      <div>
        <b>{name === "Dev" ? "Dev Patel" : "Lena Ortiz"}</b>{" "}
        <span className="s-quiet s-small">{time}</span>
        {children}
      </div>
    </div>
  );
}
function Request({ children }: { children?: ReactNode }) {
  return (
    <Message name="Lena" time="9:14">
      <p>
        Some cards fail once and work a minute later. Can we retry
        automatically?
      </p>
      {children}
    </Message>
  );
}
export function Thread({
  done = false,
  compact = false,
}: {
  done?: boolean;
  compact?: boolean;
}) {
  return (
    <Still name="threadview">
      <div className="s-bar">
        <b className="s-h">Thread</b>
        <span className="s-sep" />
        <span className="s-quiet">#payments</span>
        <span className="s-end">
          <Button>
            <Bell />
            {done ? "Following" : "Follow"}
          </Button>
          <span className="s-tool">
            <X />
          </span>
        </span>
      </div>
      <div className="s-chat">
        <Request />
        <div className="s-replies">
          <span>{done ? "2 replies" : "1 reply"}</span>
          <hr />
        </div>
        <Message name="Dev" time="9:21">
          <div className="s-promoted">
            <Sparkles />
            <div>
              promoted this to a proposal:
              <br />
              <span className="s-ref" data-done={done || undefined}>
                {done ? <CircleCheck /> : <CircleDashed />}
                <code>BIL-42</code> <b>Retry failed payments</b>
              </span>
            </div>
          </div>
        </Message>

        {done && (
          <Message name="Lena" time="14:09">
            <p>Tested it. The second try worked and I was only charged once.</p>
          </Message>
        )}
        {!compact && (
          <div className="s-box s-end-down">
            <span className="s-quiet">Reply…</span>
            <div className="s-row s-format">
              <Pilcrow />
              <i />
              <Bold />
              <Italic />
              <Code />
              <Link2 />
              <i />
              <Plus />
              <span className="s-send">
                <SendHorizontal />
              </span>
            </div>
          </div>
        )}
      </div>
    </Still>
  );
}
export function Channel() {
  return (
    <Still name="channel">
      <div className="s-bar">
        <Hash className="s-quiet" />
        <b className="s-h">payments</b>
        <span className="s-sep" />
        <span className="s-quiet">Cards, retries and receipts</span>
      </div>

      <div className="s-chat">
        <Message name="Dev" time="9:02">
          <p>The receipt email is ready for review.</p>
        </Message>
        <Request>
          <div className="s-row s-small">
            <b>1 reply</b>
            <span className="s-quiet">Last reply 9:21</span>
          </div>
        </Request>
      </div>
    </Still>
  );
}
