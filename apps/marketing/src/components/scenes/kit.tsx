import {
  Bot,
  House,
  Inbox,
  PanelLeftOpen,
  Plus,
  Search,
  Server,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import "./scenes.css";

// The parts of the app that the website's product scenes are drawn with. They
// follow the app's own components (apps/platform, packages/ui) in shape, size
// and words; scenes.css holds their colors.

const people = { Lena: "Lena Ortiz", Dev: "Dev Patel" };
export type Person = keyof typeof people;

export function Avatar({ name, size = 20 }: { name: Person; size?: number }) {
  const initials = people[name].replace(/[^A-Z]/g, "");
  return (
    <span
      className="s-avatar"
      data-name={name}
      style={{
        width: size,
        height: size,
        fontSize: Math.min(12, Math.max(9, size * 0.4)),
      }}
    >
      {size < 20 ? initials[0] : initials}
    </span>
  );
}

/** Something that is on stage only during some beats of a scene. */
export function Part({
  from,
  until,
  last,
  as: Tag = "span",
  ...props
}: {
  from?: number;
  /** The first beat without it. */
  until?: number;
  /** The scene's last beat, which is the one the server renders. */
  last: number;
  as?: "span" | "div" | "li" | "article";
} & ComponentProps<"span">) {
  return (
    <Tag
      {...(props as object)}
      data-from={from}
      data-until={until}
      hidden={until !== undefined && until <= last}
    />
  );
}

export function Button({
  look = "secondary",
  press,
  children,
}: {
  look?: "primary" | "secondary" | "ghost";
  /** The name a scene's script presses it by. */
  press?: string;
  children: ReactNode;
}) {
  return (
    <span className="s-button" data-look={look} data-press={press}>
      {children}
    </span>
  );
}

type Tone = "neutral" | "good" | "danger";

export function Chip({
  tone = "neutral",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span className="s-chip" data-tone={tone}>
      {children}
    </span>
  );
}

/**
 * What a scene waits for and presses, one step per beat:
 * `[milliseconds, name of the button pressed at the end]`.
 */
export type Steps = [wait: number, press?: string][];

export function Scene({
  name,
  steps,
  phoneSteps = steps,
  children,
}: {
  name: string;
  steps: Steps;
  phoneSteps?: Steps;
  children: ReactNode;
}) {
  return (
    <div
      className={`scene s-${name}`}
      data-scene
      data-beat={steps.length}
      data-steps={JSON.stringify(steps)}
      data-phone-steps={JSON.stringify(phoneSteps)}
    >
      {children}
      <svg className="s-cursor" viewBox="0 0 20 22" data-cursor aria-hidden>
        <path d="M3 2v15.2l4.1-3.6 2.5 5.7 3-1.3-2.5-5.6 5.5-.5z" />
      </svg>
    </div>
  );
}

export function Rail({ inbox = false }: { inbox?: boolean }) {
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
      {inbox ? (
        <span className="s-current">
          <Inbox />
        </span>
      ) : (
        <Inbox />
      )}
      <hr />
      <span className="s-project">BIL</span>
      <hr />
      <Bot />
      <Server />
      <Avatar name="Dev" size={26} />
    </div>
  );
}

export function Still({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  return <div className={`scene s-${name}`}>{children}</div>;
}

export function Agent({
  name = "Forge",
  size = 20,
}: {
  name?: "Forge" | "Tester" | "Reviewer";
  size?: number;
}) {
  return (
    <span
      className="s-agent"
      data-name={name}
      style={{ width: size, height: size }}
    >
      {name === "Forge" ? "F" : name.slice(0, 2).toUpperCase()}
    </span>
  );
}
