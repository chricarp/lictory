// A table of three or more columns does not fit a phone. styles.css stacks its
// rows there, each value under its column's name, so every cell carries that
// name. The explicit roles keep it a table for screen readers, which drop the
// native ones when CSS changes how a table is displayed.

type Node = {
  type: string;
  tagName?: string;
  value?: unknown;
  properties?: Record<string, unknown>;
  children?: Node[];
};

const roles: Record<string, string> = {
  table: "table",
  thead: "rowgroup",
  tbody: "rowgroup",
  tr: "row",
  th: "columnheader",
  td: "cell",
};

const text = (node: Node): string =>
  node.type === "text"
    ? String(node.value)
    : (node.children ?? []).map(text).join("");

const elements = (node: Node, tagName: string): Node[] =>
  (node.children ?? []).flatMap((child) =>
    child.tagName === tagName ? [child] : elements(child, tagName),
  );

const isCell = ({ tagName }: Node) => tagName === "th" || tagName === "td";

function stackable(table: Node) {
  const columns = elements(table, "th").map((cell) => text(cell).trim());
  if (columns.length < 3) return;
  table.properties = { ...table.properties, dataStacks: "" };
  const visit = (node: Node) => {
    const role = roles[node.tagName ?? ""];
    if (role) node.properties = { ...node.properties, role };
    if (node.tagName === "tr")
      node.children?.filter(isCell).forEach((cell, index) => {
        if (cell.tagName === "td" && index > 0 && columns[index])
          cell.properties = { ...cell.properties, dataColumn: columns[index] };
      });
    node.children?.forEach(visit);
  };
  visit(table);
}

export function rehypeTables() {
  return (tree: Node) => elements(tree, "table").forEach(stackable);
}
