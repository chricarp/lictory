const LINKS = new Set(["a", "Link", "TrackedLink"]);
const BUTTONS = new Set(["button", "Button"]);

/** @param {{ type?: string, name?: string } | null | undefined} node */
function jsxName(node) {
  if (!node || node.type !== "JSXIdentifier") return null;
  return node.name ?? null;
}

/** @param {any} node */
function isRenderRoot(node) {
  const container = node.parent;
  const attribute = container?.parent;
  return (
    container?.type === "JSXExpressionContainer" &&
    attribute?.type === "JSXAttribute" &&
    attribute.name?.type === "JSXIdentifier" &&
    attribute.name.name === "render"
  );
}

const rule = {
  meta: {
    type: /** @type {const} */ ("problem"),
    docs: {
      description:
        "Disallow nested interactive controls such as a button inside a link.",
    },
    schema: [],
    messages: {
      buttonInLink:
        'A <{{inner}}> inside <{{outer}}> nests two controls. Use <Button render={<Link href="…" />}> so the link is the only control.',
      linkInButton:
        'A <{{inner}}> inside <{{outer}}> nests two controls. Use <Button render={<Link href="…" />}> or keep the button and the link as siblings.',
    },
  },
  /** @param {import("eslint").Rule.RuleContext} context */
  create(context) {
    /** @type {(string | null)[]} */
    const stack = [];
    return {
      /** @param {any} node */
      JSXElement(node) {
        const name = jsxName(node.openingElement.name);
        const ancestors = isRenderRoot(node) ? stack.slice(0, -1) : stack;
        const parentLink = [...ancestors]
          .reverse()
          .find((entry) => entry && LINKS.has(entry));
        const parentButton = [...ancestors]
          .reverse()
          .find((entry) => entry && BUTTONS.has(entry));
        if (name && BUTTONS.has(name) && parentLink) {
          context.report({
            node,
            messageId: "buttonInLink",
            data: { inner: name, outer: parentLink },
          });
        }
        if (name && LINKS.has(name) && parentButton) {
          context.report({
            node,
            messageId: "linkInButton",
            data: { inner: name, outer: parentButton },
          });
        }
        stack.push(name);
      },
      "JSXElement:exit"() {
        stack.pop();
      },
    };
  },
};

export default {
  rules: {
    "no-nested-interactive": rule,
  },
};
