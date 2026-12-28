import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import {
  activate,
  activeLocale,
  english,
  errorText,
  inLocale,
  intlLocale,
  localeFromHeader,
  matchLocale,
  msg,
  tr,
  trc,
  trServer,
  type Messages,
} from "@lictory/core/i18n/text";

// A small catalog of its own, so a wording change in a real one breaks nothing.
const italian: Messages = {
  locale: "it",
  catalog: {
    Save: "Salva",
    "state::Open": "Aperto",
    Open: "Apri",
    "{count} replies": { one: "{count} risposta", other: "{count} risposte" },
    "Approved by {name}": "Approvato da {name}",
    "Use at most {limit} characters.": "Usa al massimo {limit} caratteri.",
    "The merge was refused: {reason}": "Merge rifiutato: {reason}",
    "The branch is behind.": "Il branch è indietro.",
    "Deleted for good on {day}.": "Eliminato il {day}.",
    "{a} of {b}": "{a} su {b}",
    "Failing: {checks}.": "Non superati: {checks}.",
    "{pullRequests} merged.": "Merge eseguito: {pullRequests}.",
    "failing checks: {checks}": "controlli non superati: {checks}",
    "waiting for a review": "in attesa di una revisione",
    "Set {setting} first, please.": "Imposta prima {setting}.",
    Model: "Modello",
  },
};
const replies = { one: "{count} reply", other: "{count} replies" } as const;

afterEach(() => activate(english));

void describe("tr", () => {
  void test("writes English from the code and fills in the values", () => {
    assert.equal(tr("Approved by {name}", { name: "Ada" }), "Approved by Ada");
    assert.equal(tr(replies, { count: 1 }), "1 reply");
    assert.equal(tr(replies, { count: 0 }), "0 replies");
  });

  void test("writes the active language, choosing its plural form", () => {
    activate(italian);
    assert.equal(tr(msg("Save")), "Salva");
    assert.equal(tr(replies, { count: 1 }), "1 risposta");
    assert.equal(tr(replies, { count: 5 }), "5 risposte");
  });

  void test("a text without a translation stays English", () => {
    activate(italian);
    assert.equal(
      tr("Not translated, {name}", { name: "Ada" }),
      "Not translated, Ada",
    );
  });

  void test("a context picks between two meanings of a word", () => {
    activate(italian);
    assert.equal(tr("Open"), "Apri");
    assert.equal(trc("state", "Open"), "Aperto");
  });

  void test("a value is never read as a template", () => {
    assert.equal(
      tr("Approved by {name}", { name: "{name} $& $1" }),
      "Approved by {name} $& $1",
    );
  });
});

void describe("trServer", () => {
  void test("finds the sentence a finished text was written from", () => {
    activate(italian);
    assert.equal(
      trServer("Use at most 80 characters."),
      "Usa al massimo 80 caratteri.",
    );
  });

  void test("translates a sentence quoted in another, and leaves other values", () => {
    activate(italian);
    assert.equal(
      trServer("The merge was refused: The branch is behind."),
      "Merge rifiutato: Il branch è indietro.",
    );
    assert.equal(trServer("Approved by Save"), "Approvato da Save");
  });

  void test("translates a quoted reason that has values of its own", () => {
    activate(italian);
    assert.equal(
      trServer("The merge was refused: failing checks: ci, lint"),
      "Merge rifiutato: controlli non superati: ci, lint",
    );
  });

  void test("a title a person wrote stays as written inside a sentence", () => {
    activate(italian);
    // Alone, these are sentences short patterns know.
    assert.equal(
      trServer("Approved by Failing: ci."),
      "Approvato da Failing: ci.",
    );
    assert.equal(
      trServer("The merge was refused: Everything merged."),
      "Merge rifiutato: Everything merged.",
    );
  });

  void test("knows short sentences, without swallowing the next one", () => {
    activate(italian);
    assert.equal(trServer("Failing: ci, lint."), "Non superati: ci, lint.");
    assert.equal(trServer("#12 merged."), "Merge eseguito: #12.");
    assert.equal(
      trServer("Failing: ci. The branch is behind."),
      "Non superati: ci. Il branch è indietro.",
    );
  });

  void test("translates the sentences it knows and leaves the rest", () => {
    activate(italian);
    assert.equal(
      trServer("The host said no. The branch is behind. Ask Ada."),
      "The host said no. Il branch è indietro. Ask Ada.",
    );
    assert.equal(
      trServer("failing checks: ci; waiting for a review"),
      "controlli non superati: ci; in attesa di una revisione",
    );
    assert.equal(
      trServer("The branch is behind.\n\nAsk Ada."),
      "Il branch è indietro.\n\nAsk Ada.",
    );
  });

  void test("reasons nested without end are left at some depth", () => {
    activate(italian);
    const nested = "The merge was refused: ".repeat(50) + "no reason";
    assert.ok(
      trServer(nested).startsWith("Merge rifiutato: Merge rifiutato: "),
    );
    assert.ok(trServer(nested).endsWith("The merge was refused: no reason"));
  });

  void test("writes numbers and names settings in the reader's language", () => {
    activate(italian);
    assert.equal(
      trServer("Use at most 10,000 characters."),
      "Usa al massimo 10.000 caratteri.",
    );
    assert.equal(
      trServer("Set Model first, please."),
      "Imposta prima Modello.",
    );
  });

  void test("writes a day in the reader's language", () => {
    activate(italian);
    assert.equal(
      trServer("Deleted for good on December 28, 2026."),
      "Eliminato il 28 dicembre 2026.",
    );
  });

  void test("keeps the field an input error names", () => {
    activate(italian);
    assert.equal(
      trServer("branch.name: Use at most 80 characters."),
      "branch.name: Usa al massimo 80 caratteri.",
    );
  });

  void test("leaves what it does not know, or what almost anything matches", () => {
    activate(italian);
    assert.equal(trServer("connect ECONNREFUSED"), "connect ECONNREFUSED");
    assert.equal(trServer("3 of 4"), "3 of 4");
  });
});

void test("errorText reads caught errors and errors in a response", () => {
  activate(italian);
  assert.equal(
    errorText(new Error("The branch is behind."), "?"),
    "Il branch è indietro.",
  );
  assert.equal(
    errorText({ message: "The branch is behind." }, "?"),
    "Il branch è indietro.",
  );
  for (const nothing of [null, undefined, "text", {}, new Error("")])
    assert.equal(errorText(nothing, "Failed"), "Failed");
});

void describe("inLocale", () => {
  void test("writes in one language and restores the one before", () => {
    assert.equal(
      inLocale(italian, () => tr("Save")),
      "Salva",
    );
    assert.equal(activeLocale(), "en");
    assert.equal(tr("Save"), "Save");
  });

  void test("restores the language after an error", () => {
    assert.throws(
      () =>
        inLocale(italian, () => {
          throw new Error("no");
        }),
      /no/,
    );
    assert.equal(activeLocale(), "en");
  });

  void test("refuses asynchronous writing", () => {
    assert.throws(() => inLocale(italian, () => Promise.resolve("late")));
    assert.equal(activeLocale(), "en");
  });
});

void test("the first preferred language Lictory speaks is chosen", () => {
  assert.equal(matchLocale(["de-DE", "it-IT", "en"]), "it");
  assert.equal(matchLocale(["EN_gb", "it"]), "en");
  assert.equal(matchLocale(["de"]), "en");
  assert.equal(matchLocale([]), "en");
  assert.equal(localeFromHeader("fr;q=0.9, it-CH;q=0.8, en;q=0.7"), "it");
  assert.equal(localeFromHeader(null), "en");
});

void test("dates and numbers use a region of the active language", () => {
  activate(italian);
  assert.equal(matchLocale([intlLocale()]), "it");
});
