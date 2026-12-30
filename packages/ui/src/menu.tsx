"use client";

import type { ComponentProps, ReactElement, ReactNode } from "react";
import {
  Menu as MenuPrimitive,
  MenuCheckboxItem as MenuCheckboxItemPrimitive,
  MenuContent as MenuContentPrimitive,
  MenuGroup,
  MenuGroupLabel,
  MenuItem as MenuItemPrimitive,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem as MenuRadioItemPrimitive,
  MenuSeparator as MenuSeparatorPrimitive,
  MenuSub,
  MenuSubContent as MenuSubContentPrimitive,
  MenuSubTrigger as MenuSubTriggerPrimitive,
  MenuTrigger as MenuTriggerPrimitive,
} from "@ui-sdk/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { dropdownContentClass, dropdownItemClass } from "@lictory/ui/dropdown";
import { ownName } from "@lictory/ui/named";
import { popupContainer } from "@lictory/ui/popup";
import { cn } from "@lictory/core/lib/utils";

type Styled<Props> = Omit<Props, "className"> & { className?: string };

// A menu of actions opened from a button: arrow keys move between items,
// typing finds one, and choosing an item closes the menu.
export function Menu(props: ComponentProps<typeof MenuPrimitive>) {
  return <MenuPrimitive container={popupContainer()} {...props} />;
}

// The button that opens the menu. Pass your own button as `render`.
export function MenuTrigger({
  render,
  ...props
}: Omit<ComponentProps<typeof MenuTriggerPrimitive>, "render"> & {
  render?: ReactElement<Record<string, unknown>>;
}) {
  return <MenuTriggerPrimitive render={render} {...props} />;
}

export function MenuContent({
  className,
  align = "start",
  width,
  style,
  render,
  ...props
}: Styled<ComponentProps<typeof MenuContentPrimitive>> & {
  width?: number | "trigger";
}) {
  const label = props["aria-label"];
  return (
    <MenuContentPrimitive
      // A menu is named by its trigger unless it is given a name of its own.
      render={render ?? (label ? ownName : undefined)}
      data-popover
      align={align}
      sideOffset={4}
      collisionPadding={8}
      style={{
        width: width === "trigger" ? "var(--anchor-width)" : width,
        maxHeight: "var(--available-height)",
        ...(typeof style === "object" ? style : undefined),
      }}
      className={cn(
        dropdownContentClass,
        "min-w-40 overflow-y-auto p-1",
        className,
      )}
      {...props}
    />
  );
}

const itemClass = cn(
  dropdownItemClass,
  "data-destructive:text-destructive data-destructive:[&_svg]:text-destructive",
  // Under the pointer or the keyboard it keeps its color, on its own tint.
  "data-destructive:hover:bg-destructive/8 data-destructive:hover:text-destructive-ink data-destructive:focus:bg-destructive/8 data-destructive:focus:text-destructive-ink data-destructive:data-highlighted:bg-destructive/8 data-destructive:data-highlighted:text-destructive-ink",
);

export function MenuItem({
  className,
  ...props
}: Styled<ComponentProps<typeof MenuItemPrimitive>>) {
  return <MenuItemPrimitive className={cn(itemClass, className)} {...props} />;
}

function Checked() {
  return (
    <MenuItemIndicator className="ml-auto flex size-3.5 items-center justify-center">
      <Check className="size-3.5 text-brand" aria-hidden />
    </MenuItemIndicator>
  );
}

export function MenuCheckboxItem({
  className,
  children,
  ...props
}: Styled<ComponentProps<typeof MenuCheckboxItemPrimitive>> & {
  children?: ReactNode;
}) {
  return (
    <MenuCheckboxItemPrimitive className={cn(itemClass, className)} {...props}>
      {children}
      <Checked />
    </MenuCheckboxItemPrimitive>
  );
}

// Choosing one closes the menu, as picking any other row does.
export function MenuRadioItem({
  className,
  children,
  closeOnSelect = true,
  ...props
}: Styled<ComponentProps<typeof MenuRadioItemPrimitive>> & {
  children?: ReactNode;
}) {
  return (
    <MenuRadioItemPrimitive
      className={cn(itemClass, className)}
      closeOnSelect={closeOnSelect}
      {...props}
    >
      {children}
      <Checked />
    </MenuRadioItemPrimitive>
  );
}

export function MenuLabel({
  className,
  ...props
}: Styled<ComponentProps<typeof MenuGroupLabel>>) {
  return (
    <MenuGroupLabel
      className={cn("px-2 py-1.5 text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

export function MenuSeparator({
  className,
  ...props
}: Styled<ComponentProps<typeof MenuSeparatorPrimitive>>) {
  return (
    <MenuSeparatorPrimitive
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}

// An item that opens a submenu: hover, ArrowRight or Enter.
export function MenuSubTrigger({
  className,
  children,
  ...props
}: Styled<ComponentProps<typeof MenuSubTriggerPrimitive>> & {
  children?: ReactNode;
}) {
  return (
    <MenuSubTriggerPrimitive
      className={cn(itemClass, "data-open:bg-accent", className)}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto size-3.5" aria-hidden />
    </MenuSubTriggerPrimitive>
  );
}

export function MenuSubContent({
  className,
  style,
  ...props
}: Styled<ComponentProps<typeof MenuSubContentPrimitive>>) {
  return (
    <MenuSubContentPrimitive
      data-popover
      collisionPadding={8}
      style={{
        maxHeight: "var(--available-height)",
        ...(typeof style === "object" ? style : undefined),
      }}
      className={cn(
        dropdownContentClass,
        "max-w-64 min-w-40 overflow-y-auto p-1",
        className,
      )}
      {...props}
    />
  );
}

export { MenuGroup, MenuRadioGroup, MenuSub };
