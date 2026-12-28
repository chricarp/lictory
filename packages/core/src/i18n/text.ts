// The language people read (docs/internals/languages.md).
//
// English is written in the code and is the key of its translation: `tr("Save
// changes")` looks the text up in the active language's catalog and returns it
// unchanged when there is none. Text that is stored or sent (activity, errors)
// stays English; whoever shows it translates it for their reader (`trServer`).

export const LOCALES = ["en", "it"] as const;
export type Locale = (typeof LOCALES)[number];
export const localeNames: Record<Locale, string> = {
  en: "English",
  it: "Italiano",
};

export const isLocale = (value: unknown): value is Locale =>
  LOCALES.includes(value as Locale);

// The account's language is authoritative; the device keeps a copy for the
// first paint (apps/platform/src/lib/locale.ts).
export const LOCALE_STORAGE_KEY = "lictory-locale";

// The first language of a preference list ("it-IT", "en;q=0.8") Lictory speaks.
export function matchLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const language = tag.trim().split(/[-_;]/)[0]!.toLowerCase();
    if (isLocale(language)) return language;
  }
  return "en";
}
// An Accept-Language header lists languages by preference.
export const localeFromHeader = (header: string | null | undefined) =>
  matchLocale((header ?? "").split(","));

// A text that depends on `count` has one form per plural category of its
// language; `other` is the fallback and, in English, the key.
export type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & {
  other: string;
};
export type Catalog = Readonly<Record<string, string | Plural>>;
export type Messages = { locale: Locale; catalog: Catalog };
export const english: Messages = { locale: "en", catalog: {} };

let active: Messages = english;
let plurals: Intl.PluralRules | undefined;
let patterns: Pattern[] | undefined;

// The browser shows one language at a time and activates it before the first
// render. A server never activates one: it answers many people.
export function activate(messages: Messages) {
  active = messages;
  plurals = undefined;
  patterns = undefined;
}
export const activeLocale = () => active.locale;

// Runs `write` in another language, for text sent to one person (email).
// Synchronous on purpose: an await inside would let another reader's text be
// written in this language, so a promise is refused.
export function inLocale<T>(messages: Messages, write: () => T): T {
  const before = active;
  activate(messages);
  try {
    const result = write();
    if (result instanceof Promise)
      throw new Error("inLocale writes synchronously; await before it.");
    return result;
  } finally {
    activate(before);
  }
}

// The names in "{count} of {total}".
type Names<S extends string> = S extends `${string}{${infer N}}${infer Rest}`
  ? N | Names<Rest>
  : never;
type TextOf<M> = M extends string
  ? M
  : M extends { one: infer A extends string; other: infer B extends string }
    ? A | B
    : never;
export type Values = Record<string, string | number>;
// A plural always needs its count, which picks the form, also when the text
// does not show it.
type Needed<M> =
  Names<TextOf<M>> | (M extends { one: string } ? "count" : never);
type Arguments<M> = [Needed<M>] extends [never]
  ? []
  : [values: Record<Needed<M>, string | number>];
declare const untranslated: unique symbol;
export type Message = { readonly [untranslated]: true };
export type Source = string | Message | { one: string; other: string };

export function fill(text: string, values?: Values) {
  return values
    ? text.replace(/\{(\w+)\}/g, (whole, name: string) =>
        Object.hasOwn(values, name) ? String(values[name]) : whole,
      )
    : text;
}

// The text in the active language, before its values are filled in.
export function lookup(given: Source, values?: Values, context?: string) {
  const source = given as string | { one: string; other: string };
  const key = typeof source === "string" ? source : source.other;
  // A meaning without a translation of its own has the common one.
  const found =
    (context ? active.catalog[`${context}::${key}`] : undefined) ??
    active.catalog[key] ??
    source;
  if (typeof found === "string") return found;
  const count = Number(values?.count);
  plurals ??= new Intl.PluralRules(active.locale);
  const form = Number.isNaN(count) ? "other" : plurals.select(count);
  return (found as Plural)[form] ?? found.other;
}

// Text for people, in their language. Call it while rendering or answering,
// never at module level, where the language is not known yet: a constant holds
// `msg("…")` and whoever shows it calls `tr`.
export function tr<const M extends Source>(
  source: M,
  ...[values]: Arguments<M>
): string {
  return fill(lookup(source, values), values);
}

// The same English word with two translations ("Open" the action, "Open" the
// state) names which one it is.
export function trc<const M extends Source>(
  context: string,
  source: M,
  ...[values]: Arguments<M>
): string {
  return fill(lookup(source, values, context), values);
}

// Marks a constant for the catalogs. It is English until `tr` shows it, and
// its type is no string, so showing it untranslated does not compile.
// A context names the meaning, as for `trc`.
export function msg(text: string, context?: string): Message;
export function msg(text: string): unknown {
  return text;
}

// The English of a marked text, for what is stored, compared, logged or read
// by an agent. Never for a person: that is `tr`.
export function sourceText(text: Message | string): string;
export function sourceText(text: unknown) {
  return text;
}

type Pattern = {
  regex: RegExp;
  names: string[];
  key: string;
  // Its letters outside the values, and its longest fixed part, which a text
  // must contain before the expression is worth running.
  weight: number;
  anchor: string;
};
// Too little fixed text would match anything. Inside a sentence more is
// needed, because the value may be a title a person wrote.
const WHOLE = 5;
const QUOTED = 8;
function compilePatterns() {
  const compiled: Pattern[] = [];
  for (const [key, translation] of Object.entries(active.catalog)) {
    if (typeof translation !== "string" || !key.includes("{")) continue;
    const parts = key.split(/\{(\w+)\}/);
    const literal = parts.filter((_, i) => i % 2 === 0);
    const weight = literal.join("").replace(/\W/g, "").length;
    if (weight < WHOLE) continue;
    compiled.push({
      key,
      weight,
      anchor: literal.reduce((a, b) => (b.length > a.length ? b : a)),
      names: parts.filter((_, i) => i % 2 === 1),
      regex: new RegExp(
        `^${literal.map((text) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("([\\s\\S]+?)")}$`,
      ),
    });
  }
  return compiled.sort((a, b) => b.weight - a.weight);
}

// A day as the server writes it in a sentence ("December 28, 2026").
const serverDay = /^[A-Z][a-z]{2,8} \d{1,2}, \d{4}$/;
// A number as the server writes it ("10,000").
const serverNumber = /^\d{1,3}(,\d{3})+$/;

// A sentence quoted inside another (a reason) is translated as well; any
// other value stays as written.
function translateValue(name: string, value: string, depth: number) {
  if (serverNumber.test(value))
    return Number(value.replaceAll(",", "")).toLocaleString(active.locale);
  // A setting is named by its label, which may be one word ("Model").
  if (name === "setting") {
    const label = active.catalog[value];
    return typeof label === "string" ? label : value;
  }
  if (serverDay.test(value))
    return new Date(`${value} UTC`).toLocaleDateString(active.locale, {
      dateStyle: "long",
      timeZone: "UTC",
    });
  return /\s/.test(value)
    ? (translateSentence(value, QUOTED, depth + 1) ?? value)
    : value;
}

// The translation of a finished text, or undefined when the catalog knows
// neither it nor one of its sentences. `depth` bounds reasons in reasons.
function translateSentence(
  text: string,
  minimum: number,
  depth: number,
): string | undefined {
  const exact = active.catalog[text];
  if (typeof exact === "string") return exact;
  if (depth > 3) return undefined;
  // Input validation names the field first: "name: Use 2-10 letters."
  const [, field, rest] = /^([a-z][\w.]*: )(.+)$/s.exec(text) ?? [];
  if (field && rest) {
    const problem = translateSentence(rest, minimum, depth + 1);
    if (problem !== undefined) return field + problem;
  }
  patterns ??= compilePatterns();
  for (const { regex, names, key, weight, anchor } of patterns) {
    if (weight < minimum) break;
    if (!text.includes(anchor)) continue;
    const values = regex.exec(text)?.slice(1);
    if (!values) continue;
    // A short pattern must not swallow the sentences after its own.
    if (weight < QUOTED && values.some((value) => /[.;] |\n/.test(value)))
      continue;
    return fill(
      active.catalog[key] as string,
      Object.fromEntries(
        names.map((name, i) => [name, translateValue(name, values[i]!, depth)]),
      ),
    );
  }
  // Several sentences or lines in one text: those the catalog knows are translated.
  const parts = text.split(/(\. |; |\n+)/);
  if (parts.length === 1) return undefined;
  let known = false;
  let out = "";
  for (let i = 0; i < parts.length; i += 2) {
    const separator = parts[i + 1] ?? "";
    const stop = separator === ". " ? "." : "";
    const sentence = parts[i]! + stop;
    const translation = translateSentence(sentence, minimum, depth + 1);
    known ||= translation !== undefined;
    out += (translation ?? sentence) + separator.slice(stop.length);
  }
  return known ? out : undefined;
}

// Translates a finished English sentence Lictory wrote somewhere else: an
// error from the server, or one stored before anyone knew who would read it.
// Never for text a person wrote. What has no translation stays English.
export function trServer(text: string): string {
  if (active.locale === "en" || !text) return text;
  return translateSentence(text, WHOLE, 0) ?? text;
}

// What went wrong, in the reader's language: a caught error, or the error a
// response carries (Better Auth's `result.error`).
export function errorText(error: unknown, fallback: string) {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" && message ? trServer(message) : fallback;
}

// The locale for dates and numbers: the person's own region where it speaks
// the active language ("en-GB"), which decides day order and 24-hour time.
export function intlLocale(): string {
  const preferred =
    typeof navigator === "undefined" ? [] : (navigator.languages ?? []);
  return (
    preferred.find(
      (tag) =>
        matchLocale([tag]) === active.locale && isLocale(tag.split("-")[0]),
    ) ?? (active.locale === "en" ? "en-US" : active.locale)
  );
}
const lists = new Map<string, Intl.ListFormat>();
// "A, B and C" in the active language.
export function listText(
  items: readonly string[],
  type: "conjunction" | "disjunction" = "conjunction",
) {
  const locale = active.locale === "en" ? "en-GB" : active.locale;
  const id = `${locale} ${type}`;
  let format = lists.get(id);
  if (!format) lists.set(id, (format = new Intl.ListFormat(locale, { type })));
  return format.format(items);
}
