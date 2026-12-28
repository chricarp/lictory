import { useEffect, useState } from "react";
import {
  announcePresence,
  presenceFor,
  subscribePresence,
  PRESENCE_TTL,
} from "@lictory/platform/data/signals";
import { Avatar } from "@lictory/ui/primitives";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { tr } from "@lictory/core/i18n/text";

// "Anna and Marco are viewing this Story." Best-effort and ephemeral: it never
// affects correctness, and disappears when heartbeats stop.
export function Presence({ itemId }: { itemId: string }) {
  const { organization, userId, memberName } = useWorkspace();
  const [viewers, setViewers] = useState<string[]>([]);
  useEffect(() => {
    const update = () =>
      setViewers(
        presenceFor(organization.id, itemId).filter((id) => id !== userId),
      );
    const unsubscribe = subscribePresence(organization.id, update);
    const expiry = setInterval(update, PRESENCE_TTL / 3);
    void announcePresence(organization.id, itemId);
    const heartbeat = setInterval(
      () => void announcePresence(organization.id, itemId),
      20_000,
    );
    update();
    return () => {
      unsubscribe();
      clearInterval(expiry);
      clearInterval(heartbeat);
      void announcePresence(organization.id, null);
    };
  }, [organization.id, itemId, userId]);
  if (!viewers.length) return null;
  const names = viewers.map((id) => memberName(id));
  const text =
    names.length === 1
      ? tr("{name} is viewing", { name: names[0]! })
      : names.length === 2
        ? tr("{first} and {second} are viewing", {
            first: names[0]!,
            second: names[1]!,
          })
        : tr("{name} and {count} others are viewing", {
            name: names[0]!,
            count: names.length - 1,
          });
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
      title={names.join(", ")}
    >
      <span className="flex shrink-0 -space-x-1">
        {viewers.slice(0, 3).map((id) => (
          <Avatar
            key={id}
            userId={id}
            name={memberName(id)}
            size="xs"
            className="ring-1 ring-background"
          />
        ))}
      </span>
      <span className="hidden truncate sm:inline">{text}</span>
    </span>
  );
}
