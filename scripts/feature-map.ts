// Generates docs/internals/feature-map.md: each module in the sidebar
// (apps/platform/src/components/shell/nav-registry.tsx), the router addresses
// it owns (apps/platform/src/router.tsx), the browser specs that visit it and
// the seed helpers those specs use. `bun scripts/drive.ts <feature>` opens a
// feature at the route listed here.
// Usage: bun scripts/feature-map.ts            rewrite the map
//        bun scripts/feature-map.ts --check    fail when it is stale
import { readdirSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { format, resolveConfig } from "prettier";
import ts from "typescript";

import { sourceText } from "@lictory/core/i18n/text";
import { navSections } from "@lictory/platform/components/shell/nav-registry";

const output = "docs/internals/feature-map.md";
const routerFile = "apps/platform/src/router.tsx";
const specDir = "tests/platform";
// The organization parameter, as the router names it.
const org = "$org";

export type Feature = {
  id: string;
  label: string;
  // The section's own page: /$org/spaces.
  route: string;
  // The router address that serves it (a pattern when the page is one of
  // several sections: /$org/settings/$section).
  servedBy: string;
  // Router addresses at or below the route (the module's pages).
  routes: string[];
  // Browser specs that open the route (tests/platform/*.spec.ts).
  specs: string[];
  // Seed helpers those specs import from tests/helpers, by file.
  seeds: Map<string, Set<string>>;
};

// ------------------------------------------------------------ router

type Env = Map<string, string>;

/**
 * Every address the router declares, from `routeTree` in router.tsx,
 * without loading it (it needs a browser). Routes made by helper functions,
 * spread arrays and `.map` over a literal list are followed; any other shape
 * fails, so a new pattern cannot drop routes from the map silently.
 */
function routerPaths(sourceText = readFileSync(routerFile, "utf8")) {
  const source = ts.createSourceFile(
    routerFile,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const declarations = (statements: readonly ts.Statement[]) => {
    const found = new Map<string, ts.Expression>();
    for (const statement of statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const decl of statement.declarationList.declarations)
        if (ts.isIdentifier(decl.name) && decl.initializer)
          found.set(decl.name.text, decl.initializer);
    }
    return found;
  };
  const top = declarations(source.statements);
  const fail = (node: ts.Node, why: string): never => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    throw new Error(
      `${routerFile}:${line + 1}: ${why}; teach scripts/feature-map.ts this shape.`,
    );
  };
  const unwrap = (expr: ts.Expression): ts.Expression =>
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr)
      ? unwrap(expr.expression)
      : expr;
  const text = (expr: ts.Expression, env: Env): string => {
    expr = unwrap(expr);
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr))
      return expr.text;
    if (ts.isIdentifier(expr) && env.has(expr.text)) return env.get(expr.text)!;
    if (ts.isTemplateExpression(expr))
      return (
        expr.head.text +
        expr.templateSpans
          .map((span) => text(span.expression, env) + span.literal.text)
          .join("")
      );
    return fail(expr, "a route path that is not a literal");
  };
  const property = (call: ts.CallExpression, name: string) => {
    const options = call.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options))
      return fail(call, "createRoute without an options object");
    for (const prop of options.properties) {
      if (
        ts.isPropertyAssignment(prop) &&
        ts.isIdentifier(prop.name) &&
        prop.name.text === name
      )
        return prop.initializer;
      if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === name)
        return prop.name;
    }
    return undefined;
  };
  // The route's own segment: "/spaces", "/" for an index, "" when pathless.
  const segment = (
    expr: ts.Expression,
    env: Env,
    scope: Map<string, ts.Expression>,
  ): string => {
    expr = unwrap(expr);
    if (ts.isIdentifier(expr)) {
      const init = scope.get(expr.text) ?? top.get(expr.text);
      if (!init) return fail(expr, `unknown route "${expr.text}"`);
      return segment(init, env, scope);
    }
    if (!ts.isCallExpression(expr) || !ts.isIdentifier(expr.expression))
      return fail(expr, "an unrecognized route expression");
    const callee = expr.expression.text;
    if (callee === "createRoute") {
      const path = property(expr, "path");
      if (path) return text(path, env);
      if (property(expr, "id")) return "";
      return fail(expr, "createRoute without path or id");
    }
    const helper = top.get(callee);
    if (!helper || !ts.isArrowFunction(helper) || ts.isBlock(helper.body))
      return fail(expr, `"${callee}" is not a route helper`);
    const bound = new Map(env);
    helper.parameters.forEach((param, index) => {
      const argument = expr.arguments[index];
      if (ts.isIdentifier(param.name) && param.name.text === "path" && argument)
        bound.set("path", text(argument, env));
    });
    return segment(helper.body, bound, scope);
  };
  const join = (base: string, own: string) =>
    own === "" || own === "/"
      ? base || "/"
      : `${base}${own}`.replace("//", "/");
  const paths = new Set<string>();
  const visit = (
    expr: ts.Expression,
    base: string,
    env: Env,
    scope: Map<string, ts.Expression>,
  ): void => {
    expr = unwrap(expr);
    if (ts.isIdentifier(expr)) {
      const init = scope.get(expr.text) ?? top.get(expr.text);
      if (!init) return fail(expr, `unknown route "${expr.text}"`);
      // One route, or a list of them (`factoryRoutes`).
      return visit(init, base, env, scope);
    }
    if (ts.isArrayLiteralExpression(expr)) {
      for (const element of expr.elements)
        visit(
          ts.isSpreadElement(element) ? element.expression : element,
          base,
          env,
          scope,
        );
      return;
    }
    if (isMap(expr)) {
      // `(["epics", "stories"] as const).map((kind) => { ...; return route })`
      const call = expr as ts.CallExpression;
      const list = unwrap(
        (call.expression as ts.PropertyAccessExpression).expression,
      );
      const mapper = call.arguments[0];
      if (
        !ts.isArrayLiteralExpression(list) ||
        !mapper ||
        !ts.isArrowFunction(mapper) ||
        !ts.isIdentifier(mapper.parameters[0]!.name)
      )
        return fail(expr, "a .map that is not over a literal list");
      const name = mapper.parameters[0]!.name.text;
      for (const element of list.elements) {
        const bound = new Map(env).set(name, text(element, env));
        if (ts.isBlock(mapper.body)) {
          const local = new Map([
            ...scope,
            ...declarations(mapper.body.statements),
          ]);
          const returned = mapper.body.statements.find(ts.isReturnStatement);
          if (!returned?.expression)
            return fail(mapper, "a .map callback without a return");
          visit(returned.expression, base, bound, local);
        } else visit(mapper.body, base, bound, scope);
      }
      return;
    }
    if (
      ts.isCallExpression(expr) &&
      ts.isPropertyAccessExpression(expr.expression) &&
      expr.expression.name.text === "addChildren"
    ) {
      const parent = expr.expression.expression;
      const own =
        ts.isIdentifier(parent) && parent.text === "rootRoute"
          ? ""
          : segment(parent, env, scope);
      const full = join(base, own);
      if (own !== "") paths.add(full);
      const children = expr.arguments[0];
      if (!children || !ts.isArrayLiteralExpression(children))
        return fail(expr, "addChildren without a literal list");
      visit(children, own === "" ? base : full, env, scope);
      return;
    }
    const own = segment(expr, env, scope);
    if (own !== "") paths.add(join(base, own));
  };
  const tree = top.get("routeTree");
  if (!tree) throw new Error(`${routerFile} declares no routeTree.`);
  visit(tree, "", new Map(), new Map());
  return [...paths].sort();
}

function isMap(expr: ts.Expression) {
  expr = ts.isParenthesizedExpression(expr) ? expr.expression : expr;
  return (
    ts.isCallExpression(expr) &&
    ts.isPropertyAccessExpression(expr.expression) &&
    expr.expression.name.text === "map"
  );
}

const segments = (path: string) => path.split("/").filter(Boolean);
const isParam = (segment: string) => segment.startsWith("$");

// The router address that serves `href`: the one matching it with the most
// literal segments. The module's own first segment must match literally, so
// a renamed module never "matches" the `$project` catch-all.
function served(href: string, paths: string[]) {
  const wanted = segments(href);
  let best: { path: string; literal: number } | undefined;
  for (const path of paths) {
    const pattern = segments(path);
    if (pattern.length !== wanted.length) continue;
    const matches = pattern.every(
      (part, index) =>
        part === wanted[index] ||
        (isParam(part) && (index !== 1 || isParam(wanted[index]!))),
    );
    const literal = pattern.filter(
      (part, index) => part === wanted[index],
    ).length;
    if (matches && (!best || literal > best.literal)) best = { path, literal };
  }
  return best?.path;
}

// ------------------------------------------------------------ specs

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A spec opens a feature when one of its addresses starts with the
// organization, interpolated, and the feature's own path:
// `/${seeded.slug}/spaces`, `/${seeded.slug}/spaces/handbook`, or
// `/${seeded.slug}` alone for Home.
function visits(spec: string, suffix: string) {
  const after = suffix ? "[`/?#]" : "[`?#]";
  return new RegExp(`\`/\\$\\{[^}]+\\}${escape(suffix)}(?=${after})`).test(
    spec,
  );
}

function seedImports(spec: string) {
  const found = new Map<string, Set<string>>();
  for (const match of spec.matchAll(
    /import\s*\{([^}]*)\}\s*from\s*"\.\.\/helpers\/([\w-]+)"/g,
  )) {
    const names = match[1]!
      .split(",")
      .map((name) => name.trim().replace(/^type\s+/, ""))
      .filter((name) => /^(seed|create)[A-Z]/.test(name));
    if (!names.length) continue;
    const file = `tests/helpers/${match[2]}.ts`;
    found.set(file, new Set([...(found.get(file) ?? []), ...names]));
  }
  return found;
}

/** The features of the sidebar, in sidebar order. */
export function featureMap(): Feature[] {
  const paths = routerPaths();
  const specs = readdirSync(specDir)
    .filter((file) => file.endsWith(".spec.ts"))
    .sort()
    .map((file) => ({
      file: join(specDir, file),
      text: readFileSync(join(specDir, file), "utf8"),
    }));
  return navSections.map((section) => {
    const href = section.href(org);
    const route = served(href, paths);
    if (!route)
      throw new Error(
        `The sidebar's "${section.id}" opens ${href}, which no route in ${routerFile} serves.`,
      );
    const suffix = href.slice(`/${org}`.length);
    const visiting = specs.filter((spec) => visits(spec.text, suffix));
    const seeds = new Map<string, Set<string>>();
    for (const spec of visiting)
      for (const [file, names] of seedImports(spec.text))
        seeds.set(file, new Set([...(seeds.get(file) ?? []), ...names]));
    return {
      id: section.id,
      label: sourceText(section.label),
      route: href,
      servedBy: route,
      routes: suffix
        ? [
            ...new Set([
              route,
              ...paths.filter((path) => path.startsWith(`${href}/`)),
            ]),
          ]
        : [route],
      specs: visiting.map((spec) => spec.file),
      seeds,
    };
  });
}

// ------------------------------------------------------------ render

const code = (value: string) => `\`${value}\``;

const link = (file: string) =>
  `[${file.slice(file.lastIndexOf("/") + 1)}](../../${file})`;

function render(features: Feature[]) {
  const lines = [
    "# Feature map",
    "",
    "<!-- Generated by `bun scripts/feature-map.ts` from the sidebar (apps/platform/src/components/shell/nav-registry.tsx), the router (apps/platform/src/router.tsx) and tests/platform. Do not edit by hand: `bun run check` fails when this file is out of date. -->",
    "",
    "Where each module of the workspace lives: its sidebar entry, the router",
    "addresses it owns, the browser specs that open it and the seed helpers",
    "those specs use. Start here to find the test to extend and the data to",
    "seed for a change to a module. `$org` is the organization's slug.",
    "",
    "To see a module running against a disposable database, with a",
    "screenshot, a Playwright trace and a video, pass its ID to the driving",
    "command ([test the Lictory app](../../.agents/skills/test-lictory-app/SKILL.md)):",
    "",
    "```sh",
    "bun scripts/drive.ts spaces --out <dir>",
    "```",
  ];
  for (const feature of features) {
    const seeds = [...feature.seeds].map(
      ([file, names]) =>
        `${[...names].sort().map(code).join(", ")} (${link(file)})`,
    );
    lines.push(
      "",
      `## ${feature.label}`,
      "",
      `- ID: ${code(feature.id)}`,
      `- Route: ${code(feature.route)}${feature.servedBy === feature.route ? "" : `, served by ${code(feature.servedBy)}`}`,
      `- Addresses: ${feature.routes.map(code).join(", ")}`,
      `- Browser specs: ${feature.specs.map(link).join(", ") || "none"}`,
      `- Seed helpers: ${seeds.join("; ") || "none"}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("-h") || cliArgs.includes("--help")) {
    console.log(`Usage: bun scripts/feature-map.ts [--check]

Generates ${output} from the sidebar, the router and the browser specs.

Options:
  --check     Exit 1 when the file is out of date (writes nothing)
  -h, --help  Show this help`);
    process.exit(0);
  }
  const unknownArg = cliArgs.find((arg) => arg !== "--check");
  if (unknownArg) {
    console.error(`Unknown argument: ${unknownArg} (see --help).`);
    process.exit(64);
  }

  let features: Feature[];
  try {
    features = featureMap();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const options = await resolveConfig(output);
  const expected = await format(render(features), {
    ...options,
    filepath: output,
  });
  if (cliArgs.includes("--check")) {
    const current = await readFile(output, "utf8").catch(() => "");
    if (current !== expected) {
      console.error(
        `${output} is out of date with the sidebar, the router or the browser specs. Run: bun scripts/feature-map.ts`,
      );
      process.exit(1);
    }
  } else {
    await writeFile(output, expected);
    console.log(`Wrote ${output}`);
  }
}
