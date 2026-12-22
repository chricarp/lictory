import { describe, expect, test } from "bun:test";
import { SourceMap } from "node:module";
import { transform } from "esbuild";
import { escapeRegularExpressions, shiftMappings } from "./latin1-sources.mjs";

const latin1 = (text) =>
  [...text].every((character) => character.charCodeAt(0) <= 0xff);
const evaluate = (code) => new Function(`return (${code})`)();

describe("Latin-1 sources", () => {
  test("leaves a Latin-1 source as it is", () => {
    const text = "const a = /[«»é]/g; const b = 'x';";
    expect(escapeRegularExpressions(text)).toEqual({ text, shifts: [] });
  });

  test("escapes regular expression literals and keeps what they match", () => {
    const cases = [
      ["/[‘’‛′]/g", ["‘", "′", "'"]],
      ["/^(?:---|—-|___\\s)$/", ["—-", "---", "--"]],
      ["/[\\u0300-\\u036f]|[̀-ͯ]/g", ["\u0301", "a"]],
      ["/\\—/", ["—", "\\—"]],
      ["/\\\\—/", ["\\—", "—"]],
      ["/[\\s。、！]/u", ["。", "!"]],
      ["/^[😀]$/u", ["😀", "\uD83D"]],
      ["/^😀$/", ["😀", "\uDE00"]],
    ];
    for (const [literal, inputs] of cases) {
      const { text } = escapeRegularExpressions(`(${literal})`);
      expect(latin1(text)).toBe(true);
      const before = evaluate(literal);
      const after = evaluate(text);
      expect(after.flags).toBe(before.flags);
      for (const input of inputs)
        expect([literal, input, after.test(input)]).toEqual([
          literal,
          input,
          before.test(input),
        ]);
    }
  });

  test("leaves strings, templates and division alone", () => {
    const text = 'const s = "—", t = x`—${1}`, d = a / 2 / b, r = /—/.test(s);';
    const { text: out } = escapeRegularExpressions(text);
    expect(out).toBe(
      'const s = "—", t = x`—${1}`, d = a / 2 / b, r = /\\u2014/.test(s);',
    );
  });

  test("moves source map columns past each escape", async () => {
    const source = [
      "export function normalize(text: string) {",
      "  return text.replace(/[‘’]/g, \"'\").replace(/[“”]/g, '\"').trim();",
      "}",
      "export const after = normalize(`x`);",
    ].join("\n");
    const built = await transform(source, {
      loader: "ts",
      format: "esm",
      minifyWhitespace: true,
      sourcemap: "external",
      sourcefile: "normalize.ts",
    });
    const before = new SourceMap(JSON.parse(built.map));
    const { text, shifts } = escapeRegularExpressions(built.code);
    expect(shifts.length).toBe(4);
    const map = JSON.parse(built.map);
    map.mappings = shiftMappings(map.mappings, shifts);
    const after = new SourceMap(map);
    // Every identifier keeps its original position.
    for (const name of ["trim", "after", "normalize(`x`)"]) {
      const was = built.code.lastIndexOf(name);
      const is = text.lastIndexOf(name);
      const line = (code, at) => code.slice(0, at).split("\n").length - 1;
      const column = (code, at) => at - code.lastIndexOf("\n", at - 1) - 1;
      const original = before.findEntry(
        line(built.code, was),
        column(built.code, was),
      );
      expect(original.originalLine).toBeDefined();
      const moved = after.findEntry(line(text, is), column(text, is));
      for (const field of [
        "originalSource",
        "originalLine",
        "originalColumn",
        "name",
      ])
        expect([name, field, moved[field]]).toEqual([
          name,
          field,
          original[field],
        ]);
    }
  });
});
