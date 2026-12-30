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

type Rgb = [number, number, number];
const rgb = (value: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255) as Rgb;
const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const fromLinear = (c: number) =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
// sRGB ↔ OKLab (Björn Ottosson), as `color-mix(in oklab, …)` mixes.
function oklab([r, g, b]: Rgb): Rgb {
  const [lr, lg, lb] = [r, g, b].map(toLinear) as Rgb;
  const l = Math.cbrt(
    0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb,
  );
  const m = Math.cbrt(
    0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb,
  );
  const s = Math.cbrt(
    0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb,
  );
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function srgb([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => Math.min(1, Math.max(0, fromLinear(c)))) as Rgb;
}
const hex = (color: Rgb) =>
  `#${color
    .map((c) =>
      Math.round(c * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** `color-mix(in oklab, color amount, base)`. */
export function mix(color: string, amount: number, base: string) {
  const [x, y] = [oklab(rgb(color)), oklab(rgb(base))];
  return hex(srgb(x.map((v, i) => v * amount + y[i]! * (1 - amount)) as Rgb));
}

/** A color at partial opacity on a surface (`bg-success/8`). */
export function over(color: string, opacity: number, surface: string) {
  const [x, y] = [rgb(color), rgb(surface)];
  return hex(x.map((c, i) => c * opacity + y[i]! * (1 - opacity)) as Rgb);
}

export function contrast(a: string, b: string) {
  const luminance = (color: string) => {
    const [r, g, b] = rgb(color).map(toLinear) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}
