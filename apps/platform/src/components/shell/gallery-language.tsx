import { useState, type ReactNode } from "react";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { DotArt, type DotArtKind } from "@lictory/ui/dot-art";
import { Input } from "@lictory/ui/input";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { Switch } from "@lictory/ui/switch";

// The first part of the gallery: what every screen is made of, before any
// component. docs/internals/design.md says when to use which.

const colors: [label: string, swatches: [name: string, className: string][]][] =
  [
    [
      "Surfaces",
      [
        ["shell", "bg-shell"],
        ["background", "bg-background"],
        ["card", "bg-card"],
        ["popover", "bg-popover"],
        ["muted", "bg-muted"],
        ["accent", "bg-accent"],
        ["field", "bg-field"],
      ],
    ],
    [
      "Jobs",
      [
        ["primary", "bg-primary"],
        ["link", "bg-link"],
        ["brand", "bg-brand"],
        ["ring", "bg-ring"],
        ["input", "bg-input"],
        ["border", "bg-border"],
      ],
    ],
    [
      "Status",
      [
        ["info", "bg-info"],
        ["success", "bg-success"],
        ["warning", "bg-warning"],
        ["destructive", "bg-destructive"],
        ["merged", "bg-merged"],
      ],
    ],
    [
      "Chosen",
      [
        ["hue-blue", "bg-hue-blue"],
        ["hue-violet", "bg-hue-violet"],
        ["hue-pink", "bg-hue-pink"],
        ["hue-teal", "bg-hue-teal"],
        ["hue-orange", "bg-hue-orange"],
      ],
    ],
  ];

export function ColorExamples() {
  return colors.map(([label, swatches]) => (
    <Block key={label} label={label}>
      <ul className="flex flex-wrap gap-3">
        {swatches.map(([name, className]) => (
          <li key={name} className="w-20">
            <span
              aria-hidden
              className={cn(
                "block h-9 rounded-md shadow-(--shadow-border)",
                className,
              )}
            />
            <span className="mt-1 block font-mono text-[11px] text-muted-foreground">
              {name}
            </span>
          </li>
        ))}
      </ul>
    </Block>
  ));
}

const type: [name: string, sample: string, className?: string][] = [
  ["type-hero", "Good morning, Ada", "type-hero"],
  ["type-title", "Duplicate charge on a timeout", "type-title"],
  ["type-empty", "No agents yet", "type-empty"],
  ["type-figure", "$1,284.50", "type-figure"],
  ["type-page", "Channels", "type-page"],
  ["type-section", "Waiting on you", "type-section"],
  ["type-column", "In progress", "type-column"],
  ["13px", "Rows, buttons and fields are Geist.", "text-[13px]"],
  ["12px", "Facts beside them, 2m ago", "text-xs text-muted-foreground"],
  ["mono", "PAY-6 forge/duplicate-charge", "font-mono text-[13px]"],
];

export function TypeExamples() {
  return (
    <Block label="Type">
      <dl className="space-y-3">
        {type.map(([name, sample, className]) => (
          <div key={name} className="flex items-baseline gap-4">
            <dt className="w-24 shrink-0 font-mono text-[11px] text-muted-foreground">
              {name}
            </dt>
            <dd className={cn("min-w-0", className)}>{sample}</dd>
          </div>
        ))}
      </dl>
    </Block>
  );
}

export function ControlExamples() {
  const [view, setView] = useState("board");
  const [on, setOn] = useState(true);
  const [checked, setChecked] = useState(true);
  return (
    <>
      <Block label="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button>Approve</Button>
          <Button variant="secondary">Edit</Button>
          <Button variant="outline">Details</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="danger">Delete</Button>
          <Button disabled>Merge</Button>
        </div>
      </Block>
      <Block label="Fields">
        <div className="flex flex-wrap items-center gap-4">
          <Input
            aria-label="Name (example)"
            placeholder="Name"
            className="w-44"
          />
          <Segmented
            aria-label="View (example)"
            value={view}
            onValueChange={setView}
          >
            <SegmentedItem value="board">Board</SegmentedItem>
            <SegmentedItem value="list">List</SegmentedItem>
          </Segmented>
          <Switch
            aria-label="Notify (example)"
            checked={on}
            onCheckedChange={setOn}
          />
          <Checkbox
            aria-label="Done (example)"
            checked={checked}
            onCheckedChange={(next) => setChecked(next === true)}
          />
        </div>
      </Block>
      <Block label="Corners">
        <ul className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
          {[
            ["sm, in a control", "rounded-sm"],
            ["md, a control", "rounded-md"],
            ["lg, a card", "rounded-lg"],
            ["xl, a panel", "rounded-xl"],
          ].map(([label, className]) => (
            <li key={label}>
              <span
                aria-hidden
                className={cn(
                  "mb-1 block h-12 w-24 border border-input bg-card",
                  className,
                )}
              />
              {label}
            </li>
          ))}
        </ul>
      </Block>
    </>
  );
}

const pictures: DotArtKind[] = [
  "agent",
  "work",
  "channels",
  "code",
  "inbox",
  "knowledge",
  "proposal",
  "planning",
  "recovery",
  "review",
  "access",
  "search",
];

export function PictureExamples() {
  return (
    <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
      {pictures.map((kind) => (
        <li
          key={kind}
          className="grid justify-items-center gap-2 rounded-xl bg-background p-3 shadow-(--shadow-border)"
        >
          <span className="grid h-24 w-full place-items-center">
            <DotArt
              kind={kind}
              className="mb-0 max-h-24 max-w-full in-data-[gallery-theme=light]:[mask-image:var(--dots)]"
            />
          </span>
          <span className="font-mono text-[11px] text-muted-foreground">
            {kind}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-background p-4 shadow-(--shadow-border)">
      <p className="mb-3 text-xs font-semibold text-muted-foreground">
        {label}
      </p>
      {children}
    </div>
  );
}
