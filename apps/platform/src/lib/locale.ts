import { loadMessages } from "@lictory/core/i18n/messages";
import {
  activate,
  activeLocale,
  isLocale,
  LOCALE_STORAGE_KEY,
  matchLocale,
  type Locale,
} from "@lictory/core/i18n/text";

// The language the app is shown in. The account's choice is authoritative
// (lib/session follows it); this device keeps a copy, so the first paint and
// the signed-out pages already use it. Without one, the browser's applies.
export function deviceLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLocale(saved)) return saved;
  } catch {}
  return matchLocale(navigator.languages ?? [navigator.language]);
}

const remember = (locale: Locale) => {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {}
};

// Shows a language: text rendered from now on is written in it. One whose
// catalog does not load leaves the app in the language it has.
export async function showLocale(locale: Locale) {
  if (locale === activeLocale()) return;
  try {
    activate(await loadMessages(locale));
    document.documentElement.lang = locale;
  } catch (error) {
    console.error(error);
  }
}

const save = (locale: Locale) =>
  fetch("/api/preferences", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ locale }),
  });

// A person's session names their language. On their first visit it names none,
// and the one they are reading becomes theirs, so email arrives in it too.
// An app already on screen reloads: its text is written in the old language.
export async function followAccountLocale(
  saved: string | null | undefined,
  onScreen: boolean,
) {
  if (!isLocale(saved)) {
    save(activeLocale()).catch(() => undefined);
    return;
  }
  remember(saved);
  if (saved === activeLocale()) return;
  if (onScreen) window.location.reload();
  else await showLocale(saved);
}

// Account settings: saves the choice, then reloads the app in it.
export async function chooseLocale(locale: Locale): Promise<boolean> {
  const response = await save(locale).catch(() => null);
  if (!response?.ok) return false;
  remember(locale);
  window.location.reload();
  return true;
}
