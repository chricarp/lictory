import {
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
  type Ref,
} from "react";
import { FileText, Hash, Paperclip } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { InputGroup, InputGroupAddon } from "@lictory/ui/ai/input-group";
import { Button } from "@lictory/ui/button";
import { Tooltip } from "@lictory/ui/tooltip";
import { useChannels } from "@lictory/platform/components/channels/store";
import { pageItems } from "@lictory/platform/components/editor/commands";
import {
  MarkdownEditor,
  type MarkdownEditorHandle,
  type MarkdownEditorProps,
} from "@lictory/platform/components/editor/markdown-editor";
import type { MenuItem } from "@lictory/platform/components/editor/suggestions";
import { usePlace } from "@lictory/platform/components/workspace/place";
import { useReferences } from "@lictory/platform/components/references/data";
import { mayName } from "@lictory/platform/components/workspace/readers";
import {
  useWorkspace,
  useWorkspacePeople,
} from "@lictory/platform/components/workspace/provider";
import { canWrite } from "@lictory/platform/data/connection";
import { DraftFiles, type AgentFiles } from "./agent-files";
import { intlLocale, tr } from "@lictory/core/i18n/text";

// The one field in which a person writes to an agent: a new task, what to
// add to an item it gets, and what to say while it works. The words may name
// items, pages and channels, which the agent reads with Lictory's tools, and
// carry files. Enter sends, Shift+Enter breaks the line.

const MOST_MORE = 5;

// Channels and pages, offered behind "#" after the work items.
function useMoreReferences() {
  const { organization } = useWorkspace();
  const { list } = useChannels();
  const { directory } = useWorkspacePeople();
  const { pages } = useReferences();
  const place = usePlace();
  return useMemo(
    () =>
      (query: string): MenuItem[] => {
        const q = query.trim().toLowerCase();
        return [
          ...pageItems(query, pages(place))
            .slice(0, MOST_MORE)
            .map((item) => ({
              ...item,
              alternate: undefined,
              group: tr("Pages"),
              icon: <FileText aria-hidden className="size-4" />,
            })),
          ...list
            .filter(
              (c) =>
                c.kind !== "direct" &&
                c.name &&
                !c.archivedAt &&
                mayName(directory, place, c.projectId) &&
                c.name.toLowerCase().includes(q),
            )
            .sort(
              (a, b) =>
                Number(!a.member) - Number(!b.member) ||
                a.name!.localeCompare(b.name!),
            )
            .slice(0, MOST_MORE)
            .map((channel): MenuItem => ({
              id: channel.id,
              label: channel.name!,
              group: tr("Channels"),
              icon: <Hash aria-hidden className="size-4" />,
              run: (editor, range) =>
                editor
                  .chain()
                  .focus()
                  .deleteRange(range)
                  .insertContent([
                    {
                      type: "text",
                      text: `#${channel.name}`,
                      marks: [
                        {
                          type: "link",
                          attrs: {
                            href: `${window.location.origin}${paths.channel(organization.slug, channel.id)}`,
                          },
                        },
                      ],
                    },
                    { type: "text", text: " " },
                  ])
                  .run(),
            })),
        ];
      },
    [list, pages, place, directory, organization.slug],
  );
}

const draftKey = (key: string) => `lictory:draft:${key}`;

// Unsent words, kept in this tab until they are sent.
export function useDraftText(key: string, initial = "") {
  const [text, setText] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey(key)) ?? initial;
    } catch {
      return initial;
    }
  });
  const latest = useRef(text);
  const write = (next: string) => {
    latest.current = next;
    setText(next);
    try {
      sessionStorage.setItem(draftKey(key), next);
    } catch {
      // Storage may be unavailable; the open field still holds the text.
    }
  };
  const forget = () => {
    latest.current = "";
    setText("");
    try {
      sessionStorage.removeItem(draftKey(key));
    } catch {
      // Nothing was kept.
    }
  };
  // Takes words back that did not arrive, unless others were written since.
  const restore = (words: string) => {
    if (!latest.current.trim()) write(words);
  };
  return [text, write, forget, restore] as const;
}

const carriesFiles = (event: DragEvent) =>
  event.dataTransfer.types.includes("Files");

export function ChatField({
  value,
  onValueChange,
  files,
  onSubmit,
  atMenu,
  label,
  labelledBy,
  describedBy,
  placeholder,
  maxLength,
  autoFocus,
  disabled = false,
  minHeight = "3.25rem",
  className,
  ref,
  children,
  action,
}: {
  value: string;
  onValueChange: (value: string) => void;
  // Omit where the agent takes none.
  files?: AgentFiles;
  onSubmit: () => void;
  atMenu?: MarkdownEditorProps["atMenu"];
  // Its name: words of its own, or the heading above it.
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  placeholder: string;
  maxLength: number;
  autoFocus?: boolean;
  disabled?: boolean;
  minHeight?: string;
  className?: string;
  ref?: Ref<MarkdownEditorHandle>;
  // The choices below the words, and what sends them.
  children?: ReactNode;
  action?: ReactNode;
}) {
  const { connection } = useWorkspace();
  const moreReferences = useMoreReferences();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const accepts = !!files && !disabled;
  const note =
    value.length > maxLength
      ? tr("At most {count} characters. Put longer text in a file or a page.", {
          count: maxLength.toLocaleString(intlLocale()),
        })
      : (files?.problem ??
        (canWrite(connection)
          ? undefined
          : tr("You’re offline. Your text stays here until you can send it.")));
  return (
    <InputGroup
      data-chat-field
      className={cn(
        "has-[[data-markdown-editor]:focus]:shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_22%,transparent),0_0_0_4px_color-mix(in_srgb,var(--foreground)_5%,transparent)]",
        className,
      )}
      onPasteCapture={(event) => {
        const pasted = [...event.clipboardData.files];
        if (!pasted.length || !accepts) return;
        event.preventDefault();
        event.stopPropagation();
        files.add(pasted);
      }}
      onDragOver={(event) => {
        if (!accepts || !carriesFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDropCapture={(event) => {
        setDragging(false);
        if (!accepts || !carriesFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        files.add([...event.dataTransfer.files]);
      }}
    >
      <MarkdownEditor
        ref={ref}
        value={value}
        onValueChange={onValueChange}
        moreReferences={moreReferences}
        atMenu={atMenu}
        onSubmit={onSubmit}
        enterSubmits
        compact
        toolbar={false}
        autoFocus={autoFocus}
        disabled={disabled}
        minHeight={minHeight}
        maxHeight="40dvh"
        placeholder={placeholder}
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className="text-[14px]"
        containerClassName="rounded-[1.25rem] border-0 bg-transparent px-1 pt-1 ring-0 focus-within:border-transparent focus-within:ring-0"
      />
      {files && <DraftFiles files={files} disabled={disabled} />}
      {note && (
        <p role="alert" className="px-4 pb-1 text-xs text-destructive">
          {note}
        </p>
      )}
      <InputGroupAddon className="flex-wrap pt-1.5">
        {files && (
          <>
            <Tooltip label={tr("Attach files or pictures")}>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7"
                aria-label={tr("Attach files")}
                disabled={disabled}
                onClick={() => input.current?.click()}
              >
                <Paperclip aria-hidden className="size-3.5" />
              </Button>
            </Tooltip>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              aria-hidden
              tabIndex={-1}
              onChange={(event) => {
                const chosen = [...(event.target.files ?? [])];
                event.target.value = "";
                files.add(chosen);
              }}
            />
          </>
        )}
        {children}
        {action && (
          <span className="ml-auto flex items-center gap-2.5">{action}</span>
        )}
      </InputGroupAddon>
      {dragging && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 grid place-items-center rounded-[1.25rem] border-2 border-dashed border-primary/50 bg-card/90 text-[13px] font-medium"
        >
          {tr("Drop to attach")}
        </div>
      )}
    </InputGroup>
  );
}

// Whether what is written can go: nothing too long, every file there.
export const canSend = (
  text: string,
  maxLength: number,
  files?: Pick<AgentFiles, "ready">,
) => text.length <= maxLength && (files?.ready ?? true);
