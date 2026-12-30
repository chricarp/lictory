import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { Plugin } from "@tiptap/pm/state";
import { templateHints } from "@lictory/core/spaces/templates";

// A template's prompt is italic, so it reads as guidance. Whatever a person
// writes in its place is their text and does not inherit that.
export const TemplateHint = Extension.create({
  name: "templateHint",
  addProseMirrorPlugins: () => {
    const hints = templateHints();
    return [
      new Plugin({
        appendTransaction(transactions, before, state) {
          const { italic } = state.schema.marks;
          const { $from } = state.selection;
          const hint = before.selection.$from.parent.textContent;
          if (
            !italic ||
            !transactions.some((tr) => tr.docChanged) ||
            transactions.some(isChangeOrigin) ||
            !$from.parent.isTextblock ||
            !hints.has(hint) ||
            $from.parent.textContent === hint
          )
            return null;
          return state.tr
            .removeMark($from.start(), $from.end(), italic)
            .removeStoredMark(italic);
        },
      }),
    ];
  },
});
