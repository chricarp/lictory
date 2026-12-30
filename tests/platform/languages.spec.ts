import { test, expect, type Browser } from "@playwright/test";
import { eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { consentStatePath } from "../consent-setup";
import { clientAddress } from "../helpers/client-address";
import { password, seedWorkspace, signIn, withDb } from "../helpers/seed";

const browserIn = async (browser: Browser, locale: string) => {
  const context = await browser.newContext({
    locale,
    storageState: consentStatePath,
    extraHTTPHeaders: { "x-forwarded-for": clientAddress() },
  });
  return { context, page: await context.newPage() };
};

const savedLocale = (userId: string) =>
  withDb(async (db) => {
    const [row] = await db
      .select({ locale: s.user.locale })
      .from(s.user)
      .where(eq(s.user.id, userId));
    return row?.locale;
  });

test("a first visit takes the browser's language, and the person's choice follows them to another browser", async ({
  browser,
}) => {
  const seeded = await seedWorkspace({
    name: "Languages",
    key: "LANG",
    users: ["Livia Lingua"],
  });

  // The signed-out pages and the first visit are in the browser's language.
  const italian = await browserIn(browser, "it-IT");
  const language = italian.page.locator("html");
  await italian.page.goto("/sign-in");
  await expect(language).toHaveAttribute("lang", "it");
  await italian.page
    .getByLabel("Email", { exact: true })
    .fill(seeded.owner.email);
  await italian.page.getByLabel("Password", { exact: true }).fill(password);
  await italian.page
    .getByRole("button", { name: "Accedi", exact: true })
    .click();
  await expect(italian.page).toHaveURL(new RegExp(`/${seeded.slug}`));
  await expect.poll(() => savedLocale(seeded.owner.id)).toBe("it");

  // Choosing another reloads the app in it and saves it to the account.
  await italian.page.goto("/account");
  await expect(
    italian.page.getByRole("heading", { name: "Lingua", exact: true }),
  ).toBeVisible();
  await italian.page.getByRole("radio", { name: "English" }).click();
  await expect(language).toHaveAttribute("lang", "en");
  await expect(
    italian.page.getByRole("heading", { name: "Language", exact: true }),
  ).toBeVisible();
  expect(await savedLocale(seeded.owner.id)).toBe("en");
  await italian.page.getByRole("radio", { name: "Italiano" }).click();
  await expect(language).toHaveAttribute("lang", "it");
  await italian.context.close();

  // A browser in another language shows the account's once signed in.
  const english = await browserIn(browser, "en-GB");
  await signIn(english.page, seeded.owner.email);
  await expect(english.page.locator("html")).toHaveAttribute("lang", "it");
  await english.page.goto("/account");
  await expect(
    english.page.getByRole("heading", { name: "Lingua", exact: true }),
  ).toBeVisible();
  await english.context.close();
});
