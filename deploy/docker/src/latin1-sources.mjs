// V8 keeps every script's source in memory for as long as the process runs,
// one byte per character when all of them are Latin-1 and two bytes otherwise:
// one em dash in a 4 MB chunk costs the API 4 MB. esbuild's ASCII output
// escapes every string, template and identifier, but leaves regular
// expression literals as written (escaping changes their `source`), so a
// package's /[“”]/ keeps its whole chunk wide. This rewrites the characters
// above U+00FF in regular expression literals as \u escapes, which match the
// same text, and moves the source map's columns to the new positions.
import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

// Whether text[start, end) holds a character above U+00FF.
function wide(text, start = 0, end = text.length) {
  for (let i = start; i < end; i++) if (text.charCodeAt(i) > 0xff) return true;
  return false;
}
const hex = (code) => "\\u" + code.toString(16).toUpperCase().padStart(4, "0");

/**
 * @param {string} text JavaScript source
 * @returns {{ text: string, shifts: { line: number, column: number, by: number }[] }}
 *   the source with its regular expression literals in Latin-1, and every
 *   insertion as the generated line and column after which the rest of the
 *   line moves right `by` characters
 */
export function escapeRegularExpressions(text) {
  if (!wide(text)) return { text, shifts: [] };
  const source = ts.createSourceFile(
    "bundle.js",
    text,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS,
  );
  const literals = [];
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const start = node.getStart(source);
      if (wide(text, start, node.end)) literals.push([start, node.end]);
    } else ts.forEachChild(node, visit);
  };
  visit(source);
  if (!literals.length) return { text, shifts: [] };

  let out = "";
  let copied = 0;
  const shifts = [];
  // Line starts, to report each insertion as line and column.
  const lineStarts = source.getLineStarts();
  let line = 0;
  for (const [start, end] of literals) {
    for (let i = start; i < end; i++) {
      const code = text.charCodeAt(i);
      if (code <= 0xff) continue;
      while (line + 1 < lineStarts.length && lineStarts[line + 1] <= i) line++;
      // A wide character is one UTF-16 unit, or two for a surrogate pair;
      // \uD83D\uDE00 is the same character with and without the u flag.
      const units = code >= 0xd800 && code <= 0xdbff && i + 1 < end ? 2 : 1;
      const escaped =
        hex(code) + (units === 2 ? hex(text.charCodeAt(i + 1)) : "");
      // An identity escape (\—) brings its own backslash.
      let backslashes = 0;
      while (text.charCodeAt(i - 1 - backslashes) === 92) backslashes++;
      const from = backslashes % 2 === 1 ? i - 1 : i;
      out += text.slice(copied, from) + escaped;
      copied = i + units;
      shifts.push({
        line,
        column: from - lineStarts[line],
        by: escaped.length - (copied - from),
      });
      i += units - 1;
    }
  }
  return { text: out + text.slice(copied), shifts };
}

const base64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// The first field of a source map segment: its generated column, relative to
// the previous segment of the line (base64 VLQ).
function readColumn(segment) {
  let value = 0;
  let shift = 0;
  let i = 0;
  for (;;) {
    const digit = base64.indexOf(segment[i++]);
    value += (digit & 31) << shift;
    shift += 5;
    if (!(digit & 32)) break;
  }
  return {
    delta: value & 1 ? -(value >>> 1) : value >>> 1,
    rest: segment.slice(i),
  };
}

function writeColumn(delta) {
  let value = delta < 0 ? (-delta << 1) | 1 : delta << 1;
  let out = "";
  do {
    let digit = value & 31;
    value >>>= 5;
    if (value) digit |= 32;
    out += base64[digit];
  } while (value);
  return out;
}

/**
 * @param {string} mappings a source map's `mappings`
 * @param {{ line: number, column: number, by: number }[]} shifts
 */
export function shiftMappings(mappings, shifts) {
  if (!shifts.length) return mappings;
  const lines = mappings.split(";");
  const byLine = Map.groupBy(shifts, (s) => s.line);
  for (const [line, moves] of byLine) {
    if (!lines[line]) continue;
    let column = 0;
    let moved = 0;
    lines[line] = lines[line]
      .split(",")
      .map((segment) => {
        const { delta, rest } = readColumn(segment);
        column += delta;
        const next =
          column +
          moves.reduce((sum, s) => (s.column < column ? sum + s.by : sum), 0);
        const written = writeColumn(next - moved) + rest;
        moved = next;
        return written;
      })
      .join(",");
  }
  return lines.join(";");
}

/** Rewrites a built file, and its source map beside it, in place. */
export function keepLatin1(file) {
  const before = readFileSync(file, "utf8");
  const { text, shifts } = escapeRegularExpressions(before);
  if (!shifts.length) return;
  writeFileSync(file, text);
  const mapFile = `${file}.map`;
  const map = JSON.parse(readFileSync(mapFile, "utf8"));
  map.mappings = shiftMappings(map.mappings, shifts);
  writeFileSync(mapFile, JSON.stringify(map));
}
