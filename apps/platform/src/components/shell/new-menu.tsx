import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@lictory/ui/menu";
import { Kbd } from "@lictory/ui/primitives";
import { useSingleKeyShortcuts } from "@lictory/platform/lib/session";
import { tr } from "@lictory/core/i18n/text";

// The one New button: what the organization can make, a menu only when
// there is more than one.

export type NewAction = {
  id: string;
  label: string;
  // What happens next, where two actions stand side by side.
  description: string;
  icon: ReactNode;
  // Its single-key shortcut (lib/shortcuts.ts).
  shortcut?: string;
  run: () => void;
};

function NewMenu({
  actions,
  trigger,
  side,
}: {
  actions: readonly NewAction[];
  trigger: React.ReactElement<Record<string, unknown>>;
  side: "bottom" | "right";
}) {
  const singleKey = useSingleKeyShortcuts();
  return (
    <Menu>
      <MenuTrigger render={trigger} />
      <MenuContent width={264} side={side}>
        {actions.map((action) => (
          <MenuItem
            key={action.id}
            label={action.label}
            onSelect={action.run}
            className="items-start py-2"
          >
            <span
              aria-hidden
              className="mt-0.5 text-muted-foreground [&_svg]:size-4"
            >
              {action.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{action.label}</span>
              <span className="block text-xs text-muted-foreground">
                {action.description}
              </span>
            </span>
            {singleKey && action.shortcut && (
              <span aria-hidden className="[@media(pointer:coarse)]:hidden">
                <Kbd>{action.shortcut}</Kbd>
              </span>
            )}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

export function SidebarNew({
  actions,
  compact,
}: {
  actions: readonly NewAction[];
  compact: boolean;
}) {
  const singleKey = useSingleKeyShortcuts();
  const only = actions.length === 1 ? actions[0]! : undefined;
  if (!actions.length) return null;
  const label = only?.label ?? tr("New");
  const className = cn(
    "flex h-8 items-center gap-2 rounded-md bg-card text-[13px] font-medium text-foreground shadow-(--shadow-border) focus-ring transition-shadow outline-none hover:shadow-(--shadow-border-hover)",
    compact ? "w-8 justify-center" : "min-w-0 flex-1 px-2",
  );
  const content = (
    <>
      <Plus className="size-4 shrink-0" aria-hidden />
      <span className={compact ? "sr-only" : "truncate"}>{label}</span>
    </>
  );
  if (only)
    return (
      <button
        type="button"
        onClick={only.run}
        title={
          singleKey && only.shortcut
            ? `${label}  ${only.shortcut}`
            : compact
              ? label
              : undefined
        }
        aria-keyshortcuts={singleKey ? only.shortcut : undefined}
        className={className}
      >
        {content}
      </button>
    );
  return (
    <NewMenu
      actions={actions}
      side={compact ? "right" : "bottom"}
      trigger={
        <button
          type="button"
          title={compact ? label : undefined}
          className={className}
        >
          {content}
        </button>
      }
    />
  );
}

// The phone's top bar.
export function PhoneNew({ actions }: { actions: readonly NewAction[] }) {
  const only = actions.length === 1 ? actions[0]! : undefined;
  if (!actions.length) return null;
  const button = (
    <Button
      variant="ghost"
      size="icon"
      aria-label={only?.label ?? tr("New")}
      className="size-8"
      onClick={only?.run}
    >
      <Plus className="size-4" />
    </Button>
  );
  return only ? (
    button
  ) : (
    <NewMenu actions={actions} side="bottom" trigger={button} />
  );
}
