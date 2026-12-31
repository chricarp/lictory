import {
  identifier,
  identifierPattern,
  views,
  type Project,
} from "@lictory/core/lib/work-items";
import { tr, trc } from "@lictory/core/i18n/text";

export const productName = "Lictory";

type TitleContext = {
  organization: { name: string; parts?: { work: boolean } };
  // The project named by the route, when any.
  project: Project | undefined;
  // The open item, once the store has it.
  item: { title: string; number: number } | undefined;
  // The space and page named by a Spaces route, once synchronized.
  space?: { name: string };
  page?: { title: string };
};

// The browser title for a workspace route: what the page is about, then the
// project or organization it belongs to, then the product. Derived from the
// pathname so the title stays correct while the shell stays mounted across
// client navigations.
export function workspaceTitle(pathname: string, ctx: TitleContext) {
  const [, ...rest] = pathname.split("/").filter(Boolean); // org, ...
  const [first, second, third] = rest;
  const parts: string[] = [];
  const context = ctx.project?.name ?? ctx.organization.name;
  switch (first) {
    case undefined:
      parts.push(tr("Home"), ctx.organization.name);
      break;
    case "channels":
      parts.push(tr("Channels"), ctx.organization.name);
      break;
    case "factory":
      parts.push(
        second === "machines"
          ? tr("Machines")
          : second === "sessions"
            ? tr("Agent activity")
            : tr("Agents"),
        ctx.organization.name,
      );
      break;
    case "code":
      parts.push(tr("Changes"), ctx.organization.name);
      break;
    case "usage":
      parts.push(tr("Usage"), ctx.organization.name);
      break;
    case "search":
      parts.push(tr("Search"), ctx.organization.name);
      break;
    case "intelligence":
      parts.push("Litto", ctx.organization.name);
      break;
    case "inbox":
      parts.push(tr("Inbox"), ctx.organization.name);
      break;
    case "settings":
      parts.push(tr("Settings"), ctx.organization.name);
      break;
    case "spaces": {
      const space = ctx.space?.name ?? tr("Space");
      if (second === undefined) parts.push(tr("Spaces"), ctx.organization.name);
      else if (third === "pages") {
        if (ctx.page) parts.push(ctx.page.title);
        parts.push(space);
      } else if (third === "settings") parts.push(tr("Settings"), space);
      else parts.push(space, ctx.organization.name);
      break;
    }
    case "account":
      parts.push(tr("Account"));
      break;
    case "items":
      if (second) parts.push(decodeURIComponent(second).toUpperCase());
      break;
    default: {
      // Project-scoped surfaces.
      if (second === undefined) parts.push(context);
      else if (
        second === "epics" ||
        second === "stories" ||
        second === "items"
      ) {
        if (third === undefined)
          parts.push(
            ctx.organization.parts?.work === false
              ? tr("Tasks")
              : tr("All items"),
            context,
          );
        else {
          const title = itemTitle(third, ctx);
          if (title) parts.push(title);
          parts.push(context);
        }
      } else if (second === "proposals") parts.push(tr("Proposals"), context);
      else if (second === "refinement") parts.push(tr("Refinement"), context);
      else if (second === "board") parts.push(tr("Board"), context);
      else if (second === "backlog") parts.push(tr("Backlog"), context);
      else if (second === "queue") parts.push(tr("Agent queue"), context);
      else if (second === "reviews") parts.push(tr("Needs my review"), context);
      else if (second === "views" && third) {
        const view = views.find((v) => v.id === third);
        parts.push(view ? tr(view.label) : trc("noun", "View"), context);
      } else parts.push(context);
    }
  }
  if (!parts.length) parts.push(ctx.organization.name);
  return [...parts, productName].join(" · ");
}

function itemTitle(segment: string, ctx: TitleContext) {
  if (ctx.item) {
    const id = identifier(ctx.project, ctx.item.number);
    return ctx.item.title ? `${id} ${ctx.item.title}` : id;
  }
  const raw = decodeURIComponent(segment);
  // A UUID (right after creation) is not a useful title; the item arrives
  // from the store a moment later.
  return identifierPattern.test(raw) ? raw.toUpperCase() : undefined;
}
