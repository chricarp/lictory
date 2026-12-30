// The translation catalogs against the text in the code
// (docs/internals/languages.md): every text marked with tr, trc, rich or msg
// has a translation in each language, with the same values and tags, and no
// catalog keeps a text the code no longer has.
//
//   bun scripts/messages.ts --check            what is missing, stale or wrong
//   bun scripts/messages.ts --missing [path…]  the missing texts as JSON, to
//                                              translate and add to a catalog
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { LOCALES, type Plural } from "../packages/core/src/i18n/text";

const root = fileURLToPath(new URL("..", import.meta.url));
const sources = ["apps/api", "apps/platform", "apps/worker", "packages/core"]
  .concat("packages/ui", "packages/zero")
  .map((directory) => join(directory, "src"));

type Entry = string | Plural;
type Use = { source: Entry; where: string };
const uses = new Map<string, Use>();
const problems: string[] = [];

const literal = (node: ts.Expression | undefined): string | undefined => {
  if (!node) return undefined;
  if (ts.isParenthesizedExpression(node)) return literal(node.expression);
  return ts.isStringLiteralLike(node) ? node.text : undefined;
};

// The texts of a first argument: a literal, a plural object, or a choice
// between them. Anything else is a constant marked where it is written.
function texts(node: ts.Expression): Entry[] {
  const text = literal(node);
  if (text !== undefined) return [text];
  if (ts.isParenthesizedExpression(node)) return texts(node.expression);
  if (ts.isConditionalExpression(node))
    return [...texts(node.whenTrue), ...texts(node.whenFalse)];
  if (ts.isObjectLiteralExpression(node)) {
    const forms = Object.fromEntries(
      node.properties.flatMap((property) => {
        if (!ts.isPropertyAssignment(property)) return [];
        const form = literal(property.initializer);
        return form === undefined ? [] : [[property.name.getText(), form]];
      }),
    );
    if (forms.one && forms.other) return [forms as Plural];
  }
  return [];
}

function read(file: string) {
  const code = readFileSync(join(root, file), "utf8");
  if (!code.includes("i18n/")) return;
  const source = ts.createSourceFile(
    file,
    code,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const visit = (node: ts.Node, inFunction: boolean) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      const contextual = name === "trc";
      const argument = node.arguments[contextual ? 1 : 0];
      const where = `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
      if (["tr", "trc", "rich", "msg"].includes(name) && argument) {
        if (name !== "msg" && !inFunction)
          problems.push(
            `${where}: ${name}() runs before the language is known. Mark the constant with msg() and call tr() where it is shown.`,
          );
        const context = contextual
          ? literal(node.arguments[0])
          : literal(node.arguments[{ rich: 2, msg: 1 }[name] ?? 9]);
        for (const entry of texts(argument)) {
          const key = typeof entry === "string" ? entry : entry.other;
          const id = context ? `${context}::${key}` : key;
          if (!uses.has(id)) uses.set(id, { source: entry, where });
        }
      }
    }
    const inside = inFunction || ts.isFunctionLike(node);
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(source, false);
}

for (const directory of sources)
  for (const name of readdirSync(join(root, directory), { recursive: true })) {
    const file = join(directory, String(name));
    if (
      /\.tsx?$/.test(file) &&
      !/\.(test|test-helper)\.tsx?$/.test(file) &&
      !file.includes("/i18n/text")
    )
      read(relative(root, join(root, file)));
  }

// Values and tags a text names, in any order.
const slots = (text: string) =>
  [...new Set(text.match(/\{\w+\}|<\/?\w+>/g) ?? [])].sort().join(" ");
const forms = (entry: Entry) =>
  typeof entry === "string" ? [entry] : Object.values(entry);

const missing = new Map<string, Record<string, Entry>>();
for (const locale of LOCALES) {
  if (locale === "en") continue;
  const directory = join("packages/core/src/i18n", locale);
  const translated = new Map<string, string>();
  for (const name of readdirSync(join(root, directory)).sort()) {
    if (!name.endsWith(".json")) continue;
    const file = join(directory, name);
    const catalog = JSON.parse(
      readFileSync(join(root, file), "utf8"),
    ) as Record<string, Entry>;
    for (const [key, translation] of Object.entries(catalog)) {
      const use = uses.get(key);
      const earlier = translated.get(key);
      const quoted = JSON.stringify(key);
      if (earlier)
        problems.push(`${file}: ${quoted} is already in ${earlier}.`);
      translated.set(key, file);
      if (!use) {
        problems.push(
          `${file}: ${quoted} is no longer in the code. Remove it.`,
        );
        continue;
      }
      // One form may leave out a value ("un elemento" for one).
      const wanted = new Set(slots(forms(use.source).at(-1)!).split(" "));
      const main =
        typeof translation === "string" ? translation : translation.other;
      if (!main?.trim()) problems.push(`${file}: ${quoted} is empty.`);
      else if (slots(main) !== [...wanted].join(" "))
        problems.push(
          `${file}: ${quoted} needs the values ${[...wanted].join(" ") || "(none)"}; its translation has ${slots(main) || "none"}.`,
        );
    }
  }
  for (const [key, use] of uses)
    if (!translated.has(key)) {
      const file = use.where.replace(/:\d+$/, "");
      missing.set(file, { ...missing.get(file), [key]: use.source });
      problems.push(
        `${use.where}: no ${locale} translation of ${JSON.stringify(key)}.`,
      );
    }
}

const SHOWN = 50;
const [mode, ...paths] = process.argv.slice(2);
if (mode === "--missing") {
  const chosen = [...missing].filter(
    ([file]) => !paths.length || paths.some((path) => file.startsWith(path)),
  );
  console.log(
    JSON.stringify(
      Object.assign({}, ...chosen.map(([, entries]) => entries)),
      null,
      2,
    ),
  );
} else if (mode === "--check") {
  if (problems.length) {
    console.error(
      `${problems.slice(0, SHOWN).join("\n")}\n${problems.length > SHOWN ? `… and ${problems.length - SHOWN} more\n` : ""}\nAdd or fix the translations in packages/core/src/i18n/<language>/ (docs/internals/languages.md).`,
    );
    process.exit(1);
  }
  console.log(`${uses.size} texts, translated in every language.`);
} else {
  console.error("Usage: bun scripts/messages.ts --check | --missing [path…]");
  process.exit(64);
}
