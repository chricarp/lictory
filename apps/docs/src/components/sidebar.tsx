"use client";

import {
  Fragment,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronRight } from "lucide-react";
import Link from "fumadocs-core/link";
import { getBreadcrumbItemsFromPath } from "fumadocs-core/breadcrumb";
import { usePathname } from "fumadocs-core/framework";
import type * as PageTree from "fumadocs-core/page-tree";
import { SidebarItem, useSidebar } from "fumadocs-ui/components/sidebar/base";
import { useTreeContext, useTreePath } from "fumadocs-ui/contexts/tree";
import type { BreadcrumbProps } from "fumadocs-ui/layouts/docs/page";
import {
  GROUP_FOLDER,
  NAV_FOLDER,
  isLayoutFolder,
} from "@lictory/docs/lib/sidebar-tree";

// The sidebar's page tree as navigation: one <nav>, each group a heading
// over a list of links (lib/sidebar-tree.ts groups the tree). Only the group
// of the current page is open, so a reader sees a few choices, not every
// page; the closed lists stay in the document for crawlers.

const normalize = (url: string) =>
  url.length > 1 && url.endsWith("/") ? url.slice(0, -1) : url;
export const isPage = (url: string, pathname: string) =>
  normalize(url) === normalize(pathname);

function Item({ item }: { item: PageTree.Item }) {
  const pathname = usePathname();
  const active = isPage(item.url, pathname);
  return (
    <li>
      <SidebarItem
        href={item.url}
        external={item.external}
        active={active}
        aria-current={active ? "page" : undefined}
        className="docs-nav-link"
      >
        {item.url === "/" ? "Home" : item.name}
      </SidebarItem>
    </li>
  );
}

/** A heading or link whose button opens and closes the list below it. */
function Section({
  label,
  link,
  current,
  children,
}: {
  label: ReactNode;
  /** The section's own page (MCP tools): the label opens it. */
  link?: PageTree.Item;
  current: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const pathname = usePathname();
  // Following a link into a section opens it; what a reader opened stays.
  const [open, setOpen] = useState(current);
  const [wasCurrent, setWasCurrent] = useState(current);
  if (current !== wasCurrent) {
    setWasCurrent(current);
    if (current) setOpen(true);
  }
  const toggle = {
    type: "button",
    "aria-expanded": open,
    "aria-controls": id,
    onClick: () => setOpen(!open),
  } as const;
  const chevron = <ChevronRight aria-hidden="true" />;
  const active = !!link && isPage(link.url, pathname);
  return (
    <li className="docs-nav-section" data-open={open} data-current={current}>
      {link ? (
        <div className="docs-nav-folder">
          <SidebarItem
            href={link.url}
            active={active}
            aria-current={active ? "page" : undefined}
            className="docs-nav-link"
          >
            {label}
          </SidebarItem>
          <button
            {...toggle}
            aria-label={`Pages in ${typeof label === "string" ? label : "this section"}`}
          >
            {chevron}
          </button>
        </div>
      ) : (
        <h2>
          <button {...toggle}>
            {label}
            {chevron}
          </button>
        </h2>
      )}
      <ul id={id} hidden={!open}>
        {children}
      </ul>
    </li>
  );
}

/** Where the keyboard starts: the current page, or its closed section. */
function start(drawer: HTMLElement) {
  let place = drawer.querySelector<HTMLElement>("nav [aria-current]");
  for (
    let closed = place?.closest("ul[hidden]");
    closed;
    closed = place?.closest("ul[hidden]")
  )
    place = drawer.querySelector(`[aria-controls="${closed.id}"]`);
  return place ?? drawer.querySelector<HTMLElement>("nav a");
}

/**
 * On a phone the navigation is a drawer over the page: Escape closes it, the
 * keyboard starts and stays inside it, and the page behind does not scroll.
 */
function useDrawer() {
  const { open, setOpen, mode } = useSidebar();
  const ref = useRef<HTMLElement>(null);
  const shown = open && mode === "drawer";
  useEffect(() => {
    const drawer = ref.current?.closest<HTMLElement>("#nd-sidebar-mobile");
    if (!shown || !drawer) return;
    const opener = document.querySelector<HTMLElement>(
      '#nd-subnav [aria-controls="nd-sidebar-mobile"]',
    );
    const covered = behind(drawer);
    for (const element of covered) element.inert = true;
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    const first = start(drawer);
    // It takes no focus until it is visible, a frame or two from now.
    let frame = 0;
    const enter = (tries: number) => {
      first?.focus({ preventScroll: true });
      if (first && document.activeElement !== first && tries > 0)
        frame = requestAnimationFrame(() => enter(tries - 1));
    };
    enter(30);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", escape);
    return () => {
      document.documentElement.style.overflow = overflow;
      document.removeEventListener("keydown", escape);
      cancelAnimationFrame(frame);
      for (const element of covered) element.inert = false;
      opener?.focus({ preventScroll: true });
    };
  }, [shown, setOpen]);
  return ref;
}

/** All that lies outside the drawer, but not its shade: a tap there closes it. */
function behind(drawer: HTMLElement) {
  const found: HTMLElement[] = [];
  for (
    let element: HTMLElement = drawer;
    element !== document.body && element.parentElement;
    element = element.parentElement
  )
    for (const other of element.parentElement.children)
      if (
        other instanceof HTMLElement &&
        other !== element &&
        !other.matches("[data-state]") &&
        !other.inert
      )
        found.push(other);
  return found;
}

function Navigation({ children }: { children: ReactNode }) {
  return (
    <nav ref={useDrawer()} aria-label="Documentation" className="docs-nav">
      <ul>{children}</ul>
    </nav>
  );
}

function Folder({
  item,
  children,
}: {
  item: PageTree.Folder;
  children: ReactNode;
}) {
  const path = useTreePath();
  if (item.$id === NAV_FOLDER) return <Navigation>{children}</Navigation>;
  // A folder that is only its own page is that page.
  if (item.children.length === 0)
    return item.index ? <Item item={item.index} /> : null;
  return (
    <Section
      label={item.name}
      link={item.$id?.startsWith(GROUP_FOLDER) ? undefined : item.index}
      current={path.includes(item)}
    >
      {children}
    </Section>
  );
}

export const sidebarComponents = { Item, Folder };

// Fumadocs' breadcrumb, without the folders that only shape the sidebar: a
// page under "Plan" shows no trail; one in "MCP tools" shows that folder.
export function Breadcrumb({
  includeRoot,
  includeSeparator,
  includePage,
  className,
  ...props
}: BreadcrumbProps) {
  const path = useTreePath();
  const { root } = useTreeContext();
  const items = useMemo(
    () =>
      getBreadcrumbItemsFromPath(
        root,
        path.filter((node) => !isLayoutFolder(node)),
        { includePage, includeSeparator, includeRoot },
      ),
    [includePage, includeRoot, includeSeparator, path, root],
  );
  if (items.length === 0) return null;
  return (
    <div {...props} className={`docs-breadcrumb ${className ?? ""}`}>
      {items.map((item, i) => (
        <Fragment key={i}>
          {i !== 0 && <ChevronRight aria-hidden="true" />}
          {item.url ? (
            <Link href={item.url}>{item.name}</Link>
          ) : (
            <span>{item.name}</span>
          )}
        </Fragment>
      ))}
    </div>
  );
}
