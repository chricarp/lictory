import { useQuery } from "@rocicorp/zero/react";
import { Hash, Lock, MessagesSquare } from "lucide-react";
import { queries } from "@lictory/zero/queries";
import { paths } from "@lictory/core/lib/paths";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Link } from "@lictory/platform/lib/navigation";
import { useChannels } from "@lictory/platform/components/channels/store";
import { channelLabel } from "@lictory/platform/components/channels/data";
import { msg, tr, type Message } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// The other direction of promotion: the conversations a work item was
// promoted from (or recorded a decision or discussion from). Only channels I
// can read reach me, so a private conversation never shows that it
// discussed this item.

type Promotion = {
  readonly id: string;
  readonly channelId: string;
  readonly messageId: string;
  readonly kind: string;
};

const linkedTo = msg("Linked to {channel}");
const kindLabel: Record<string, Message> = {
  proposal: msg("Promoted from {channel}"),
  decision: msg("Decision recorded from {channel}"),
  discussion: msg("Discussion opened from {channel}"),
};

export function ItemConversations({ workItemId }: { workItemId: string }) {
  const { organization, memberName } = useWorkspace();
  const { byId } = useChannels();
  const [rows] = useQuery(
    queries.workItemConversations({
      organizationId: organization.id,
      workItemId,
    }),
  );
  const promotions = (rows as readonly Promotion[]).flatMap((p) => {
    const channel = byId.get(p.channelId);
    return channel ? [{ ...p, channel }] : [];
  });
  if (!promotions.length) return null;
  return (
    <section aria-label={tr("Conversations")} className="mt-10">
      <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <MessagesSquare className="size-3.5" aria-hidden />{" "}
        {tr("Conversations")}
      </h2>
      <ul className="space-y-1">
        {promotions.map((p) => {
          const { channel } = p;
          const name = channelLabel(channel, memberName);
          return (
            <li key={p.id} className="text-[13px] text-muted-foreground">
              {rich(kindLabel[p.kind] ?? linkedTo, {
                channel: (
                  <Link
                    href={`${paths.channel(organization.slug, p.channelId)}?message=${encodeURIComponent(p.messageId)}`}
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    {channel.kind === "private" ? (
                      <Lock className="size-3" aria-hidden />
                    ) : channel.kind === "direct" ? null : (
                      <Hash className="size-3" aria-hidden />
                    )}
                    {name}
                  </Link>
                ),
              })}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
