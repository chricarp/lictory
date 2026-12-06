import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import ts from "typescript";
import {
  projectKeyPattern,
  reservedProjectKeys,
} from "@lictory/core/contracts/protocol";

// Collects every static first segment declared directly under `orgRoute` in
// `router.tsx` (including routes created by helper functions and spread arrays).
// Throws if a child of `orgRoute` has an unrecognized shape so new route
// helpers cannot bypass the check silently.
function orgStaticSegments(sourceText: string): string[] {
  const source = ts.createSourceFile(
    "router.tsx",
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const decls = new Map<string, ts.Expression>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations)
      if (ts.isIdentifier(decl.name) && decl.initializer)
        decls.set(decl.name.text, decl.initializer);
  }

  const stringLiteral = (node: ts.Expression): string | undefined =>
    ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
      ? node.text
      : undefined;

  const pathFromCreateRoute = (call: ts.CallExpression): string | undefined => {
    const arg = call.arguments[0];
    if (!arg || !ts.isObjectLiteralExpression(arg)) return undefined;
    for (const prop of arg.properties) {
      if (
        ts.isPropertyAssignment(prop) &&
        ts.isIdentifier(prop.name) &&
        prop.name.text === "path"
      )
        return stringLiteral(prop.initializer);
    }
    return undefined;
  };

  // Resolves a single child route expression to its `path` string.
  const resolveRoutePath = (expr: ts.Expression): string => {
    if (
      ts.isCallExpression(expr) &&
      ts.isPropertyAccessExpression(expr.expression) &&
      expr.expression.name.text === "addChildren"
    )
      return resolveRoutePath(expr.expression.expression);
    if (ts.isIdentifier(expr)) {
      const init = decls.get(expr.text);
      assert.ok(init, `Could not resolve route declaration "${expr.text}".`);
      return resolveRoutePath(init);
    }
    if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
      if (expr.expression.text === "createRoute") {
        const path = pathFromCreateRoute(expr);
        assert.ok(
          path !== undefined,
          "createRoute call is missing a literal path.",
        );
        return path;
      }
      const helper = decls.get(expr.expression.text);
      if (
        helper &&
        (ts.isArrowFunction(helper) || ts.isFunctionExpression(helper))
      ) {
        const paramIndex = helper.parameters.findIndex(
          (p) => ts.isIdentifier(p.name) && p.name.text === "path",
        );
        if (paramIndex >= 0 && expr.arguments[paramIndex]) {
          const path = stringLiteral(expr.arguments[paramIndex]);
          if (path !== undefined) return path;
        }
      }
    }
    assert.fail(
      `Unrecognized orgRoute child expression: ${expr.getText(source)}`,
    );
  };

  // Locate `orgRoute.addChildren([...])` anywhere in the file.
  let children: ts.ArrayLiteralExpression | undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "orgRoute" &&
      node.expression.name.text === "addChildren" &&
      node.arguments[0] &&
      ts.isArrayLiteralExpression(node.arguments[0])
    ) {
      children = node.arguments[0];
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(
    children,
    "Could not find orgRoute.addChildren([...]) in router.tsx.",
  );

  const paths: string[] = [];
  for (const element of children.elements) {
    if (ts.isSpreadElement(element)) {
      assert.ok(
        ts.isIdentifier(element.expression),
        `Unrecognized spread in orgRoute.addChildren: ${element.getText(source)}`,
      );
      const init = decls.get(element.expression.text);
      assert.ok(
        init && ts.isArrayLiteralExpression(init),
        `Could not resolve spread array "${element.expression.text}".`,
      );
      for (const item of init.elements) paths.push(resolveRoutePath(item));
    } else {
      paths.push(resolveRoutePath(element));
    }
  }

  const segments = new Set<string>();
  for (const routePath of paths) {
    const first = routePath.replace(/^\/+/, "").split("/")[0] ?? "";
    if (!first || first.startsWith("$")) continue;
    segments.add(first);
  }
  return [...segments].sort();
}

function missingReservedKeys(
  sourceText: string,
  reserved: ReadonlySet<string>,
): string[] {
  return orgStaticSegments(sourceText)
    .map((segment) => segment.toUpperCase())
    .filter((key) => projectKeyPattern.test(key) && !reserved.has(key));
}

void test("every static /$org/<module> route that is a valid project key is reserved", () => {
  const routerSource = readFileSync(
    join(import.meta.dirname, "router.tsx"),
    "utf8",
  );
  const missing = missingReservedKeys(routerSource, reservedProjectKeys);
  assert.deepEqual(
    missing,
    [],
    "Add these route segments to reservedProjectKeys in packages/core/src/contracts/protocol.ts so projects cannot shadow them.",
  );
});

void test("the check catches an unreserved module route", () => {
  const sample = `
    const orgRoute = createRoute({ path: "/$org" });
    const billingRoute = createRoute({ getParentRoute: () => orgRoute, path: "/billing" });
    const longRoute = createRoute({ getParentRoute: () => orgRoute, path: "/design-system" });
    const projectRoute = createRoute({ getParentRoute: () => orgRoute, path: "/$project" });
    orgRoute.addChildren([billingRoute, longRoute, projectRoute]);
  `;
  assert.deepEqual(missingReservedKeys(sample, reservedProjectKeys), [
    "BILLING",
  ]);
});
