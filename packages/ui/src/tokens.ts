import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The stylesheets' tokens as a browser computes them, for the tests: read
// from the files themselves, with every `var()` followed to its color.

const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );

type Tokens = Record<string, string>;

function blocks(css: string) {
  return [...css.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)].map(
    ([, selector, body]) => ({
      selector: selector!.replace(/\s+/g, " ").trim(),
      tokens: Object.fromEntries(
        [...body!.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map(
          ([, name, value]) => [name!, value!.trim()],
        ),
      ) as Tokens,
    }),
  );
}

const all = [...blocks(read("./brand.css")), ...blocks(read("./styles.css"))];
const merged = (selector: string) =>
  Object.assign(
    {},
    ...all.filter((b) => b.selector === selector).map((b) => b.tokens),
  ) as Tokens;

const light = merged(":root, [data-theme]");
const dark = merged(".dark");

/** What each personal theme's own block sets, by `name` and mode. */
export const personalThemes = all.flatMap(({ selector, tokens }) => {
  const match =
    /^(?:\[data-theme="([a-z-]+)"\]:not\(\.dark\)|\.dark\[data-theme="([a-z-]+)"\])$/.exec(
      selector,
    );
  if (!match) return [];
  return [
    {
      theme: match[1] ?? match[2]!,
      mode: match[1] ? ("light" as const) : ("dark" as const),
      own: tokens,
    },
  ];
});

/** The colors under "What a theme sets": the contract of a theme. */
export const themeContract = Object.keys(personalThemes[0]?.own ?? {}).sort();

function resolve(tokens: Tokens) {
  const color = (name: string): string => {
    let value = tokens[name];
    for (let i = 0; i < 8; i++) {
      const next = /^var\(--([a-z0-9-]+)\)$/.exec(value ?? "");
      if (!next) break;
      value = tokens[next[1]!];
    }
    if (!value) throw new Error(`--${name} is not defined`);
    return value;
  };
  return color;
}

/** Every theme in both modes, Lictory's own first. */
export const themes = [
  { theme: "lictory", mode: "light" as const, own: {} as Tokens },
  { theme: "lictory", mode: "dark" as const, own: {} as Tokens },
  ...personalThemes,
].map(({ theme, mode, own }) => ({
  theme,
  mode,
  token: resolve({ ...light, ...(mode === "dark" && dark), ...own }),
}));

const channel = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

export function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) =>
      channel(parseInt(hex.slice(i, i + 2), 16) / 255),
    );
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}
