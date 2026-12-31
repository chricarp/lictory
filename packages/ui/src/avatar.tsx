"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  Avatar as AvatarPrimitive,
  AvatarFallback,
  AvatarImage,
} from "@ui-sdk/react/avatar";
import { IntelligenceMark } from "@lictory/ui/intelligence-mark";
import { cn } from "@lictory/core/lib/utils";
import { initials } from "@lictory/core/lib/work-items";
import { safeProfileImage } from "@lictory/core/profile/photo";
import { AI_ACTOR_NAME } from "@lictory/core/contracts/ai";
import { identityColor } from "@lictory/ui/identity-color";

const Images = createContext<ReadonlyMap<string, string | null | undefined>>(
  new Map(),
);

export function AvatarImages({
  members,
  children,
}: {
  members: { id: string; image?: string | null }[];
  children: ReactNode;
}) {
  const images = useMemo(
    () => new Map(members.map((m) => [m.id, m.image])),
    [members],
  );
  return <Images.Provider value={images}>{children}</Images.Provider>;
}

export function Avatar({
  name,
  userId,
  image,
  preview = false,
  size = "sm",
  className,
}: {
  name: string;
  userId?: string | null;
  image?: string | null;
  preview?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
}) {
  const images = useContext(Images);
  const raw = image === undefined && userId ? images.get(userId) : image;
  const src = preview && raw?.startsWith("blob:") ? raw : safeProfileImage(raw);
  const intelligence = name === AI_ACTOR_NAME;
  // A person is a circle in their own color everywhere (the platform's
  // `PersonAvatar` draws the same color from the same id), never a grey
  // disc that looks the same for everyone.
  const color = intelligence ? undefined : identityColor(userId ?? name);
  // Two initials do not fit 16px: the first one, with the name on hover.
  const letters = size === "xs" ? initials(name).slice(0, 1) : initials(name);
  return (
    <AvatarPrimitive
      role="img"
      title={name}
      aria-label={name}
      style={color ? { background: color } : undefined}
      className={cn(
        "relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full font-semibold text-white",
        size === "xs" && "size-4 text-[9px]",
        size === "sm" && "size-5 text-[9px]",
        size === "md" && "size-6 text-[10px]",
        size === "lg" && "size-16 text-xl",
        intelligence && "bg-accent text-accent-foreground",
        className,
      )}
    >
      {intelligence ? (
        <IntelligenceMark className="size-[62%]" />
      ) : (
        // Drawn, not written: the avatar is named by its label, and initials as
        // text would join the visible label of a control around it (WCAG 2.5.3).
        // They stay underneath the photo while it loads, or if it fails.
        <AvatarFallback
          aria-hidden
          data-initials={letters}
          className="before:content-[attr(data-initials)]"
        />
      )}
      {!intelligence && src && (
        // Provider photos and private authenticated images cannot use the
        // public Next image optimizer.
        <AvatarImage
          key={src}
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          className="absolute inset-0 size-full rounded-full object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
        />
      )}
    </AvatarPrimitive>
  );
}
