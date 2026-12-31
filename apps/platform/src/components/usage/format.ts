import { codingTools } from "@lictory/machine-protocol/profiles";
import { usageTools, type UsageTool } from "@lictory/core/contracts/usage";
import { intlLocale, tr } from "@lictory/core/i18n/text";
import type { Metric } from "@lictory/platform/components/usage/derive";

const formats = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();
function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat>(
  name: string,
  make: (locale: string) => T,
) {
  const locale = intlLocale();
  const key = name + locale;
  let format = formats.get(key) as T | undefined;
  if (!format) formats.set(key, (format = make(locale)));
  return format;
}

const cents = (n: number) =>
  cached(
    "usd",
    (locale) =>
      new Intl.NumberFormat(locale, {
        style: "currency",
        currency: "USD",
        currencyDisplay: "narrowSymbol",
      }),
  ).format(n);
export const dollars = (n: number) =>
  n > 0 && n < 0.01 ? "< " + cents(0.01) : cents(n);
export const tokens = (n: number) =>
  cached(
    "tokens",
    (locale) =>
      new Intl.NumberFormat(locale, {
        notation: "compact",
        maximumFractionDigits: 1,
      }),
  ).format(n);
export const count = (n: number) => n.toLocaleString(intlLocale());
export const percent = (share: number): string =>
  share > 0 && share < 0.01
    ? "< " + percent(0.01)
    : cached(
        "percent",
        (locale) =>
          new Intl.NumberFormat(locale, {
            style: "percent",
            maximumFractionDigits: 0,
          }),
      ).format(share);
export const amountOf = (metric: Metric) =>
  metric === "cost" ? dollars : tokens;

// Hours are moments, in the reader's time. Days are the server's, in UTC.
export const isHour = (at: string) => at.length > 10;
export function periodLabel(at: string, long = false) {
  if (!isHour(at))
    return cached(
      "day",
      (locale) =>
        new Intl.DateTimeFormat(locale, {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }),
    ).format(new Date(at));
  return cached(
    "hour" + long,
    (locale) =>
      new Intl.DateTimeFormat(locale, {
        ...(long && { weekday: "short" }),
        hour: "numeric",
        minute: "2-digit",
      }),
  ).format(new Date(at));
}

export const toolLabel = (tool: UsageTool) =>
  tool === "lictory" ? "Lictory" : codingTools[tool].label;
// A color stays with its tool, whatever is shown beside it.
export const toolColor = (tool: UsageTool) =>
  `var(--series-${usageTools.indexOf(tool) + 1})`;
export const modelLabel = (model: string | null) =>
  model ?? tr("Model not reported");
