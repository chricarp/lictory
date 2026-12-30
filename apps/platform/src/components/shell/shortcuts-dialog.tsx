import { Fragment, useId, useSyncExternalStore } from "react";
import { Dialog } from "@lictory/ui/dialog";
import { Kbd } from "@lictory/ui/primitives";
import { useParts } from "@lictory/platform/components/workspace/provider";
import { useSingleKeyShortcuts } from "@lictory/platform/lib/session";
import {
  formatKeyLabel,
  shortcutScopes,
  visibleShortcuts,
} from "@lictory/platform/lib/shortcuts";
import { tr } from "@lictory/core/i18n/text";

const noSubscribe = () => () => undefined;
const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad)/.test(navigator.platform);

function KeyBinding({ keys, mac }: { keys: readonly string[]; mac: boolean }) {
  if (keys.length === 2 && keys[0] === "Mod") {
    const mod = formatKeyLabel("Mod", mac);
    const second = formatKeyLabel(keys[1]!, mac);
    const text = mac
      ? `${mod.text}${second.text}`
      : `${mod.text} ${second.text}`;
    return (
      <Kbd>
        <span aria-hidden>{text}</span>
        <span className="sr-only">
          {mod.spoken} {second.text}
        </span>
      </Kbd>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      {keys.map((key, index) => {
        const formatted = formatKeyLabel(key, mac);
        return (
          <Fragment key={`${key}-${index}`}>
            {index > 0 && <span className="sr-only"> {tr("then")} </span>}
            <Kbd>
              {formatted.spoken ? (
                <>
                  <span aria-hidden>{formatted.text}</span>
                  <span className="sr-only">{formatted.spoken}</span>
                </>
              ) : (
                formatted.text
              )}
            </Kbd>
          </Fragment>
        );
      })}
    </span>
  );
}

// Plain reference of workspace shortcuts, read from `lib/shortcuts.ts`.
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const singleKey = useSingleKeyShortcuts();
  const mac = useSyncExternalStore(noSubscribe, isMac, () => false);
  const headingPrefix = useId();
  const active = visibleShortcuts(singleKey, useParts());

  return (
    <Dialog
      title={tr("Keyboard shortcuts")}
      onClose={onClose}
      width="max-w-md"
      scrollLabel={tr("Shortcuts")}
    >
      <div className="space-y-4">
        {shortcutScopes.map((scope) => {
          const items = active.filter((s) => s.scope === scope.id);
          if (items.length === 0) return null;
          const headingId = `${headingPrefix}-${scope.id}`;
          return (
            <section
              key={scope.id}
              aria-labelledby={headingId}
              className="space-y-1"
            >
              <h3
                id={headingId}
                className="text-xs font-semibold text-muted-foreground"
              >
                {tr(scope.label)}
              </h3>
              <ul className="divide-y divide-border/60">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-4 py-1.5 text-[13px]"
                  >
                    <span className="min-w-0 truncate">{tr(item.label)}</span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {item.bindings.map((binding, index) => (
                        <Fragment key={`${item.id}-${index}`}>
                          {index > 0 && (
                            <span className="text-[11px] text-muted-foreground">
                              {tr("or")}
                            </span>
                          )}
                          <KeyBinding keys={binding} mac={mac} />
                        </Fragment>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}
