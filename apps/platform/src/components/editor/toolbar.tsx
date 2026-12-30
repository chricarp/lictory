import { Fragment, useId, useState, type ReactNode } from "react";
import { Input } from "@ui-sdk/react/input";
import { Toggle } from "@ui-sdk/react/toggle";
import {
  Toolbar as ToolbarRoot,
  ToolbarButton,
  ToolbarSeparator,
} from "@ui-sdk/react/toolbar";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import {
  BetweenHorizontalEnd,
  BetweenVerticalEnd,
  Bold,
  ChevronDown,
  Code,
  FileCode2,
  FileText,
  Hash,
  ImagePlus,
  Italic,
  Link2,
  MessageSquarePlus,
  Paperclip,
  Plus,
  Redo2,
  Scale,
  Strikethrough,
  Table,
  Trash2,
  Undo2,
} from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import { ScrollStrip } from "@lictory/platform/components/shell/scroll-strip";
import { isSafePageLink } from "@lictory/core/spaces/document/schema";
import { Button } from "@lictory/ui/button";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@lictory/ui/menu";
import { Popover, usePopover } from "@lictory/ui/popover";
import {
  blocks,
  smallHeadings,
} from "@lictory/platform/components/editor/commands";
import { tr } from "@lictory/core/i18n/text";

// The formatting toolbar of every editor (page drafts and Markdown
// documents): one tab stop, arrow keys, Home and End move between controls,
// every control is labelled and toggles say whether they are on. Unavailable
// controls stay focusable so the toolbar keeps its tab stop and arrow
// order. What people reach for while
// writing stays visible (undo, the inline marks, a link, a comment); block
// styles sit in one "Text" menu and everything that inserts something in
// "Insert". Inside a table a "Table" menu appears. On narrow screens it is
// one scrollable row. `compact` (comment composers) keeps the marks, the
// link, "Insert" and attaching files.

const icon = "size-4";
const mod =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
    ? "⌘"
    : "Ctrl+";

type ButtonControl = {
  kind: "button";
  id: string;
  label: string;
  shortcut?: string;
  icon: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  run: () => void;
  separatorBefore?: boolean;
};
type MenuControl = {
  kind: "menu";
  id: string;
  label: string;
  // What the trigger shows (the current block style, "Insert").
  text: string;
  icon: ReactNode;
  items: ReactNode;
  separatorBefore?: boolean;
};
// A control that opens a form (the link's address).
type PanelControl = {
  kind: "panel";
  id: string;
  label: string;
  icon: ReactNode;
  panel: (close: () => void) => ReactNode;
  width: number;
  active: boolean;
};
type Control = ButtonControl | MenuControl | PanelControl;

const blockStyles = blocks.filter(
  (b) => b.id !== "table" && b.id !== "horizontalRule",
);
const inserts = blocks.filter(
  (b) => b.id === "table" || b.id === "horizontalRule",
);

export function Toolbar({
  editor,
  onImage,
  onFile,
  onComment,
  onDecision,
  mentions = false,
  source,
  compact = false,
  disabled,
  label = tr("Formatting"),
  framed = true,
  className,
}: {
  editor: Editor;
  // Page drafts insert images; Markdown documents attach any file.
  onImage?: () => void;
  onFile?: () => void;
  onComment?: () => void;
  onDecision?: () => void;
  mentions?: boolean;
  // Markdown documents can be edited as Markdown text.
  source?: { active: boolean; toggle: () => void };
  compact?: boolean;
  disabled: boolean;
  label?: string;
  // Its own pill (a page's editor); false when it sits in a composer's
  // frame, which then styles it through `className`.
  framed?: boolean;
  className?: string;
}) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      href: (e.getAttributes("link").href as string | undefined) ?? "",
      block: [...blocks, ...smallHeadings].find((b) =>
        b.id.startsWith("heading")
          ? e.isActive("heading", { level: Number(b.id.slice(7)) })
          : e.isActive(b.id),
      )?.id,
      table: e.isActive("table"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
      selection: !e.state.selection.empty,
    }),
  });
  const current = [...blockStyles, ...smallHeadings].find(
    (b) => b.id === state.block,
  );
  const all: (Control | false | undefined)[] = [
    !compact && {
      kind: "button",
      id: "undo",
      label: tr("Undo"),
      shortcut: `${mod}Z`,
      icon: <Undo2 className={icon} />,
      disabled: !state.canUndo,
      run: () => editor.chain().focus().undo().run(),
    },
    !compact && {
      kind: "button",
      id: "redo",
      label: tr("Redo"),
      shortcut: `${mod}Shift+Z`,
      icon: <Redo2 className={icon} />,
      disabled: !state.canRedo,
      run: () => editor.chain().focus().redo().run(),
    },
    {
      kind: "menu",
      id: "block",
      label: tr("Text style: {style}", {
        style: current ? tr(current.label) : tr("Text"),
      }),
      // Comment composers are narrow: their menus show only an icon.
      text: compact ? "" : current ? tr(current.label) : tr("Text"),
      icon: current?.icon ?? blockStyles[0]!.icon,
      separatorBefore: true,
      items: (
        <MenuRadioGroup
          value={state.block ?? "paragraph"}
          onValueChange={(id) =>
            blockStyles.find((b) => b.id === id)?.apply(editor)
          }
        >
          {blockStyles.map((b) => (
            <MenuRadioItem key={b.id} value={b.id} label={tr(b.label)}>
              <Row icon={b.icon} hint={b.hint}>
                {tr(b.label)}
              </Row>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      ),
    },
    {
      kind: "button",
      id: "bold",
      label: tr("Bold"),
      shortcut: `${mod}B`,
      icon: <Bold className={icon} />,
      pressed: state.bold,
      run: () => editor.chain().focus().toggleBold().run(),
      separatorBefore: true,
    },
    {
      kind: "button",
      id: "italic",
      label: tr("Italic"),
      shortcut: `${mod}I`,
      icon: <Italic className={icon} />,
      pressed: state.italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    !compact && {
      kind: "button",
      id: "strike",
      label: tr("Strikethrough"),
      shortcut: `${mod}Shift+S`,
      icon: <Strikethrough className={icon} />,
      pressed: state.strike,
      run: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      kind: "button",
      id: "code",
      label: tr("Inline code"),
      shortcut: `${mod}E`,
      icon: <Code className={icon} />,
      pressed: state.code,
      run: () => editor.chain().focus().toggleCode().run(),
    },
    {
      kind: "panel",
      id: "link",
      label: state.link ? tr("Edit link") : tr("Link"),
      icon: <Link2 className={icon} />,
      active: state.link,
      width: 300,
      panel: (close) => (
        <LinkForm
          editor={editor}
          href={state.href}
          linked={state.link}
          close={close}
        />
      ),
    },
    {
      kind: "menu",
      id: "insert",
      label: tr("Insert"),
      text: compact ? "" : tr("Insert"),
      icon: <Plus className={icon} />,
      separatorBefore: true,
      items: (
        <>
          {inserts.map((b) => (
            <MenuItem key={b.id} onSelect={() => b.apply(editor)}>
              <Row icon={b.icon} hint={b.hint}>
                {tr(b.label)}
              </Row>
            </MenuItem>
          ))}
          {onImage && (
            <MenuItem onSelect={onImage}>
              <Row icon={<ImagePlus />}>{tr("Image")}</Row>
            </MenuItem>
          )}
          {onFile && (
            <MenuItem onSelect={onFile}>
              <Row icon={<Paperclip />}>{tr("File or image")}</Row>
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem
            onSelect={() => editor.chain().focus().insertContent(" #").run()}
          >
            <Row icon={<Hash />} hint="#">
              {tr("Work item")}
            </Row>
          </MenuItem>
          <MenuItem
            onSelect={() => editor.chain().focus().insertContent(" [[").run()}
          >
            <Row icon={<FileText />} hint="[[">
              {tr("Link to a page")}
            </Row>
          </MenuItem>
          {onDecision && (
            <MenuItem
              // The picker opens at the caret and takes focus itself. Focusing
              // the editor first would land a frame after the picker's own
              // focus and close it: leaving the picker is how it closes.
              onSelect={() => onDecision()}
            >
              <Row icon={<Scale />}>{tr("Decision")}</Row>
            </MenuItem>
          )}
          {mentions && (
            <MenuItem
              onSelect={() => editor.chain().focus().insertContent(" @").run()}
            >
              <Row icon={<span className="font-mono">@</span>} hint="@">
                {tr("Mention someone")}
              </Row>
            </MenuItem>
          )}
        </>
      ),
    },
    ...(state.table
      ? [
          {
            kind: "menu" as const,
            id: "table",
            label: tr("Table"),
            text: tr("Table"),
            icon: <Table className={icon} />,
            items: (
              <>
                <MenuItem
                  onSelect={() => editor.chain().focus().addRowAfter().run()}
                >
                  <Row icon={<BetweenHorizontalEnd />}>
                    {tr("Add row below")}
                  </Row>
                </MenuItem>
                <MenuItem
                  onSelect={() => editor.chain().focus().addColumnAfter().run()}
                >
                  <Row icon={<BetweenVerticalEnd />}>
                    {tr("Add column after")}
                  </Row>
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  onSelect={() => editor.chain().focus().deleteRow().run()}
                >
                  <Row icon={<Trash2 />}>{tr("Delete row")}</Row>
                </MenuItem>
                <MenuItem
                  onSelect={() => editor.chain().focus().deleteColumn().run()}
                >
                  <Row icon={<Trash2 className="rotate-90" />}>
                    {tr("Delete column")}
                  </Row>
                </MenuItem>
                <MenuItem
                  destructive
                  onSelect={() => editor.chain().focus().deleteTable().run()}
                >
                  <Row icon={<Trash2 />}>{tr("Delete table")}</Row>
                </MenuItem>
              </>
            ),
          },
        ]
      : []),
    ...(onComment
      ? [
          {
            kind: "button" as const,
            id: "comment",
            label: tr("Comment on selection"),
            shortcut: `${mod}Alt+M`,
            icon: <MessageSquarePlus className={icon} />,
            disabled: !state.selection,
            run: onComment,
            separatorBefore: true,
          },
        ]
      : []),
    compact &&
      onFile && {
        kind: "button",
        id: "attach",
        label: tr("Attach a file or image"),
        icon: <Paperclip className={icon} />,
        run: onFile,
      },
    source && {
      kind: "button",
      id: "source",
      label: source.active ? tr("Edit formatted text") : tr("Edit as Markdown"),
      icon: <FileCode2 className={icon} />,
      pressed: source.active,
      run: source.toggle,
      separatorBefore: true,
    },
  ];
  // While Markdown text is edited only the way back applies.
  const controls = all.filter(
    (c): c is Control =>
      Boolean(c) && (!source?.active || (c as Control).id === "source"),
  );
  const base =
    "inline-flex h-7 min-w-0 shrink-0 cursor-default items-center justify-center gap-1 rounded-full border-0 bg-transparent p-0 font-normal text-foreground/75 transition-[background-color,color] duration-150 ease-out outline-none hover:bg-muted hover:text-foreground focus-ring data-disabled:opacity-40 data-open:bg-foreground/8 data-open:text-foreground data-pressed:bg-foreground/8 data-pressed:text-foreground data-[state=open]:bg-foreground/8 data-[state=open]:text-foreground";
  // Keeps the editor's selection while clicking.
  const keepSelection = (e: { preventDefault: () => void }) =>
    e.preventDefault();
  const root = (children: ReactNode) => (
    <ToolbarRoot
      aria-label={label}
      disabled={disabled}
      className={cn(
        "flex max-w-none [scrollbar-width:none] flex-nowrap items-center gap-0.5 overflow-x-auto rounded-full border border-transparent bg-card px-1 py-1",
        !framed && "shadow-(--shadow-border)",
        className,
      )}
    >
      {children}
    </ToolbarRoot>
  );
  const items = (
    <>
      {controls.map((control, index) => (
        <Fragment key={control.id}>
          {"separatorBefore" in control &&
            control.separatorBefore &&
            index > 0 && (
              <ToolbarSeparator className="mx-1 my-0 h-4 w-px shrink-0 self-center bg-border" />
            )}
          {control.kind === "button" ? (
            control.pressed === undefined ? (
              <ToolbarButton
                aria-label={control.label}
                title={title(control)}
                disabled={control.disabled}
                onMouseDown={keepSelection}
                onClick={control.run}
                className={cn(base, "size-7")}
              >
                {control.icon}
              </ToolbarButton>
            ) : (
              <Toggle
                aria-label={control.label}
                title={title(control)}
                pressed={control.pressed}
                onPressedChange={control.run}
                disabled={control.disabled}
                onMouseDown={keepSelection}
                className={cn(base, "size-7")}
              >
                {control.icon}
              </Toggle>
            )
          ) : control.kind === "menu" ? (
            <Menu>
              <ToolbarButton
                render={<MenuTrigger />}
                aria-label={control.label}
                title={control.label}
                className={cn(
                  base,
                  control.text ? "pr-1.5 pl-2 text-[13px]" : "size-7",
                )}
              >
                {control.icon}
                {control.text && (
                  <>
                    <span className="max-w-28 truncate">{control.text}</span>
                    <ChevronDown
                      className="size-3.5 text-muted-foreground"
                      aria-hidden
                    />
                  </>
                )}
              </ToolbarButton>
              <MenuContent width={220}>{control.items}</MenuContent>
            </Menu>
          ) : (
            <Popover
              width={control.width}
              disabled={disabled}
              trigger={({ disabled: _closed, ref, ...props }) => (
                <ToolbarButton
                  {...props}
                  ref={ref}
                  aria-label={control.label}
                  title={control.label}
                  className={cn(
                    base,
                    "size-7",
                    control.active && "bg-foreground/8 text-foreground",
                  )}
                >
                  {control.icon}
                </ToolbarButton>
              )}
            >
              {(close) => (
                <>
                  <PanelTitle>{control.label}</PanelTitle>
                  {control.panel(close)}
                </>
              )}
            </Popover>
          )}
        </Fragment>
      ))}
    </>
  );
  // In its own pill the controls scroll sideways on a phone; the strip's
  // arrow says more lies beyond the edge instead of a control cut in half.
  return framed ? (
    <ScrollStrip
      surface="bg-card"
      className="overflow-clip rounded-full bg-card shadow-(--shadow-border)"
    >
      {root(items)}
    </ScrollStrip>
  ) : (
    root(items)
  );
}

const title = (control: ButtonControl) =>
  control.shortcut ? `${control.label} (${control.shortcut})` : control.label;

// A menu row: its icon, its name and quiet text at the end (what to type
// for the same thing).
function Row({
  icon,
  hint,
  children,
}: {
  icon: ReactNode;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <>
      <span
        aria-hidden
        className="grid size-4 shrink-0 place-items-center text-muted-foreground [&>svg]:size-3.5"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint !== undefined && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {hint}
        </span>
      )}
    </>
  );
}

function PanelTitle({ children }: { children: ReactNode }) {
  const labelId = usePopover()?.labelId;
  return (
    <h2 id={labelId} className="sr-only">
      {children}
    </h2>
  );
}

// A link on the selection (or the link around the caret): its address,
// applied with Enter; "Remove" unlinks the text and keeps it. An address the
// page could not commit keeps the form open with the reason.
function LinkForm({
  editor,
  href: initial,
  linked,
  close,
}: {
  editor: Editor;
  href: string;
  linked: boolean;
  close: () => void;
}) {
  const id = useId();
  const [href, setHref] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const apply = () => {
    const value = href.trim();
    if (!value) {
      close();
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    const url = /^[a-z][a-z0-9+.-]*:|^\/|^#/i.test(value)
      ? value
      : `https://${value}`;
    if (!isSafePageLink(url)) {
      setInvalid(true);
      return;
    }
    close();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (editor.state.selection.empty && !linked)
      chain
        .insertContent({
          type: "text",
          text: value,
          marks: [{ type: "link", attrs: { href: url } }],
        })
        .run();
    else chain.setLink({ href: url }).run();
  };
  return (
    <form
      className="flex flex-col gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        apply();
      }}
    >
      <label htmlFor={id} className="text-xs font-medium">
        {tr("Link address")}
      </label>
      <Input
        id={id}
        autoFocus
        type="text"
        inputMode="url"
        value={href}
        onValueChange={(value) => {
          setHref(value);
          setInvalid(false);
        }}
        placeholder={tr("https://")}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive/60 touch:text-base"
      />
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {tr("Use a web or mail address, a /path or a #anchor.")}
        </p>
      )}
      <div className="flex justify-end gap-1">
        {linked && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              close();
              editor.chain().focus().extendMarkRange("link").unsetLink().run();
            }}
          >
            {tr("Remove link")}
          </Button>
        )}
        <Button type="submit" size="sm">
          {linked ? tr("Update") : tr("Add link")}
        </Button>
      </div>
    </form>
  );
}
