import { english, type Locale, type Messages } from "@lictory/core/i18n/text";

// A language's catalog loads when someone reads it; English needs none.
const catalogs: Record<Exclude<Locale, "en">, () => Promise<Messages>> = {
  it: () =>
    import("@lictory/core/i18n/it/index").then((module) => ({
      locale: "it",
      catalog: module.catalog,
    })),
};

export const loadMessages = (locale: Locale): Promise<Messages> =>
  locale === "en" ? Promise.resolve(english) : catalogs[locale]();
