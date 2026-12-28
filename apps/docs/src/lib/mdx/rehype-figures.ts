import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { drawDiagram } from "./diagram";

// Pictures and Mermaid fences become framed figures. This works on the
// rendered tree, so authors write plain Markdown and the Markdown copies of
// the pages (lib/markdown.ts) keep the image and the Mermaid source.
//
//   ![What it shows](/screenshots/name.webp)     <Picture>, with the image's
//   *Its caption.*                               -dark version if there is one
//
//   ```mermaid title="How a change is merged"    <Diagram>, drawn now
//   flowchart LR …

type Node = {
  type: string;
  tagName?: string;
  name?: string;
  value?: unknown;
  properties?: Record<string, unknown>;
  attributes?: Attribute[];
  children?: Node[];
  data?: { meta?: string; estree?: { body: ImportDeclaration[] } };
  position?: { start: { line: number } };
};
type Attribute = { type: string; name: string; value: unknown };
type ImportDeclaration = {
  type: string;
  source: { type: string; value: string };
  specifiers: { type: string; local: { type: string; name: string } }[];
  attributes?: never[];
};
type File = { path: string; dirname?: string };

const text = (node: Node): string =>
  node.type === "text"
    ? String(node.value)
    : (node.children ?? []).map(text).join("");
const blank = (node: Node) => node.type === "text" && !text(node).trim();
const solid = (nodes: Node[] = []) => nodes.filter((node) => !blank(node));

const isImage = (node?: Node) =>
  node?.type === "mdxJsxFlowElement" && node.name === "img";
const isScene = (node?: Node) =>
  node?.type === "mdxJsxFlowElement" && node.name === "Scene";
const isParagraph = (node?: Node) =>
  node?.type === "element" && node.tagName === "p";
const isEmphasis = (node?: Node) =>
  node?.type === "element" && node.tagName === "em";

const literal = (name: string, value: string): Attribute => ({
  type: "mdxJsxAttribute",
  name,
  value,
});
const expression = (name: string, value: unknown, node: object): Attribute => ({
  type: "mdxJsxAttribute",
  name,
  value: {
    type: "mdxJsxAttributeValueExpression",
    value: String(value),
    data: {
      estree: {
        type: "Program",
        sourceType: "module",
        body: [{ type: "ExpressionStatement", expression: node }],
      },
    },
  },
});
const number = (name: string, value: number) =>
  expression(name, value, { type: "Literal", value });
const figure = (name: string, attributes: Attribute[], caption?: Node[]) => ({
  type: "mdxJsxFlowElement",
  name,
  attributes,
  children: caption
    ? [
        {
          type: "element",
          tagName: "figcaption",
          properties: {},
          children: caption,
        },
      ]
    : [],
});

const mermaidSource = (node: Node) => {
  if (node.type !== "element" || node.tagName !== "pre") return;
  const [code] = node.children ?? [];
  const classes = code?.properties?.className;
  if (!Array.isArray(classes) || !classes.includes("language-mermaid")) return;
  return { code: code!, source: text(code!).trimEnd() };
};

export function rehypeFigures() {
  return (tree: Node, file: File) => {
    const imports = (tree.children ?? [])
      .filter((node) => node.type === "mdxjsEsm")
      .flatMap((node) => node.data?.estree?.body ?? [])
      .filter((statement) => statement.type === "ImportDeclaration");
    const added: Node[] = [];
    let diagrams = 0;
    let pictures = 0;
    let heading = "";

    const picture = (image: Node, caption?: Node[]) => {
      const source = image.attributes?.find(({ name }) => name === "src");
      const variable = (source?.value as { value?: string })?.value;
      const statement = imports.find(({ specifiers }) =>
        specifiers.some(({ local }) => local.name === variable),
      );
      if (!source || !statement) return;
      const attributes = (image.attributes ?? []).filter(
        ({ name }) => name !== "title",
      );
      // The first picture is on the first screen; the others load on the way.
      if (++pictures === 1) attributes.push(literal("loading", "eager"));
      const dark = statement.source.value.replace(/(\.\w+)$/, "-dark$1");
      if (file.dirname && existsSync(resolve(file.dirname, dark))) {
        const local = { type: "Identifier", name: `${variable}Dark` };
        added.push({
          type: "mdxjsEsm",
          value: "",
          data: {
            estree: {
              type: "Program",
              sourceType: "module",
              body: [
                {
                  type: "ImportDeclaration",
                  source: { type: "Literal", value: dark },
                  specifiers: [{ type: "ImportDefaultSpecifier", local }],
                  attributes: [],
                },
              ],
            } as { body: ImportDeclaration[] },
          },
        });
        attributes.push(expression("dark", local.name, local));
      }
      return figure("Picture", attributes, caption);
    };

    const diagram = (
      { code, source }: { code: Node; source: string },
      caption?: Node[],
    ) => {
      const title = /title="([^"]+)"/.exec(code.data?.meta ?? "")?.[1];
      const label =
        title ??
        caption?.map(text).join("").trim() ??
        (heading ? `Diagram: ${heading}` : "Diagram");
      try {
        const { svg, width, narrow } = drawDiagram(source, {
          id: `diagram-${++diagrams}`,
          label,
        });
        return figure(
          "Diagram",
          [
            literal("svg", svg),
            number("width", width),
            ...(narrow
              ? [
                  literal("narrow", narrow.svg),
                  number("narrowWidth", narrow.width),
                ]
              : []),
          ],
          caption,
        );
      } catch (error) {
        const line = code.position?.start.line;
        throw new Error(
          `${file.path}${line ? `:${line}` : ""}: this Mermaid diagram cannot be drawn: ${(error as Error).message}`,
          { cause: error },
        );
      }
    };

    const walk = (parent: Node) => {
      const children = parent.children ?? [];
      for (let index = 0; index < children.length; index += 1) {
        const node = children[index]!;
        if (/^h[1-6]$/.test(node.tagName ?? "")) heading = text(node).trim();
        const content = isParagraph(node) ? solid(node.children) : [node];
        const [first, second] = content;
        const mermaid = mermaidSource(node);
        if (
          !mermaid &&
          !isScene(node) &&
          !(isImage(first) && content.length <= 2)
        ) {
          walk(node);
          continue;
        }
        // The caption: emphasis on the next line, or a paragraph of its own.
        let caption: Node[] | undefined;
        let end = index + 1;
        if (second) {
          if (!isEmphasis(second)) continue;
          caption = second.children;
        } else {
          while (children[end] && blank(children[end]!)) end += 1;
          const next = solid(children[end]?.children);
          if (
            isParagraph(children[end]) &&
            next.length === 1 &&
            isEmphasis(next[0])
          ) {
            caption = next[0]!.children;
            end += 1;
          } else end = index + 1;
        }
        const drawn = mermaid
          ? diagram(mermaid, caption)
          : isScene(node)
            ? figure("Scene", node.attributes ?? [], caption)
            : picture(first!, caption);
        if (drawn) children.splice(index, end - index, drawn);
      }
    };
    walk(tree);
    tree.children?.unshift(...added);
  };
}
