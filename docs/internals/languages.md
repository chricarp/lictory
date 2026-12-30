# Languages

Lictory speaks English and Italian. Each person reads the app, and the email it
sends them, in their own language; an organization has none.

## Which language

`user.locale` holds the person's language. It is empty until their first
visit, which records the browser's language (English when Lictory does not
speak it). They change it under Account settings → Language, and the app
reloads in it. The browser keeps a copy for the first paint and the
signed-out pages (`apps/platform/src/lib/locale.ts`).

Email uses the recipient's language. Before there is an account it uses the
language of the browser that asked; an invitation to someone whose language
is not known yet, the inviter's.

Three things have no single reader and stay as they are:

- **Text people wrote** and names an organization chose (statuses, types,
  disciplines, projects) are never translated.
- **Text for agents** (MCP, prompts, tool descriptions), the CLI, logs and what
  Lictory posts to Slack are English.
- **What a model writes** follows the text it works on: Litto answers in the
  language of the question, and a review or a draft uses the language of the
  specification.

## How text is written

English is written in the code and is its translation's key, so there is no
English catalog and a missing translation shows English:

```tsx
import { msg, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

tr("Save changes");
tr("Approved by {name}", { name });
tr({ one: "{count} reply", other: "{count} replies" }, { count });
rich("Read <link>the guide</link>.", {
  link: (text) => <a href={guide}>{text}</a>,
});
```

- Write whole sentences. A sentence built from parts (`` `${verb} ${noun}` ``,
  a word chosen inside a template) cannot be translated: write each variant.
- `tr` runs while rendering or answering, never at module level, where the
  language is not known yet. A constant holds `msg("…")`, whose type is not a
  string, and whoever shows it calls `tr(label)`.
- One English word with two meanings names its context: `trc("state",
"Open")`, or `msg("Open", "state")` with `trc("state", label)`. Its key in the
  catalog is `state::Open`. Without that key the plain entry is shown.
- Dates and numbers use `intlLocale()`, lists `listText()`.

## Text that is stored or sent

Several people read the same activity, notification or error, so none of it is
stored translated. Activity and notifications store what happened (a kind and
its values) and are written when shown. Error messages, and the reasons stored
with a failed job, are English sentences. The server never activates a
language, so `tr` in server code returns English, and the browser translates
the finished sentence when it shows it: `trServer(message)` finds the catalog
entry it was written from, values included, and `errorText(error, fallback)`
does so for a caught error. Email is the exception that has one reader:
`inLocale(messages, () => …)` writes it.

## Catalogs

`packages/core/src/i18n/<language>/*.json` map the English text to its
translation. A text is in one file only; `common.json` has what several areas
use. A plural entry has the forms of its language (`one`, `other`, …).

`bun scripts/messages.ts --missing [path…]` prints the texts without a
translation, ready to fill in. `bun run check` fails when a text has none, when
a translation names other values than its text, or when a catalog keeps a text
the code no longer has.

To add a language: add it to `LOCALES` and `localeNames` in `i18n/text.ts` and
to `catalogs` in `i18n/messages.ts`, and create its directory.

## Italian

Address the person as _tu_. Buttons are imperatives (Salva, Elimina), what is
going on is a noun (Salvataggio in corso…). Sentence case, typographic
apostrophes (’), quotation marks “ ”. Avoid forms that assume a person's
gender (“Ti diamo il benvenuto”, not “Benvenuto”), and an article or
preposition elided before a value (“di {name}”, not “dell’{name}”). Prefer the
short form: Italian runs about a fifth longer than English.

Terms of the [glossary](glossary.md):

| English                      | Italian                                         |
| ---------------------------- | ----------------------------------------------- |
| Organization                 | organizzazione                                  |
| Part, Work & Spaces, Factory | parte, Lavoro e Spazi, Factory                  |
| Project                      | progetto                                        |
| Team                         | team                                            |
| Owner, administrator, member | proprietario, amministratore, membro            |
| Instance administrator       | amministratore dell’istanza                     |
| Discipline                   | disciplina                                      |
| Work item, item              | elemento di lavoro, elemento                    |
| Proposal                     | proposta                                        |
| Specification                | specifica                                       |
| Revision                     | versione                                        |
| Review, reviewer, to review  | revisione, revisore, rivedere                   |
| Approval, stale              | approvazione, non più valida                    |
| Request changes              | richiedere modifiche                            |
| Live draft                   | bozza condivisa                                 |
| Thread, discussion           | thread, discussione                             |
| Blocking                     | bloccante                                       |
| Suggestion                   | suggerimento                                    |
| Proposed change              | modifica proposta                               |
| Finding, concern             | osservazione                                    |
| Check                        | controllo                                       |
| Ready, readiness             | pronto, prontezza                               |
| Sign off, sign-off           | confermare, conferma                            |
| Override                     | deroga                                          |
| Decision                     | decisione                                       |
| Delivery                     | consegna                                        |
| Breakdown                    | scomposizione                                   |
| Status                       | stato                                           |
| Refinement                   | affinamento                                     |
| Sprint, cycle                | sprint, ciclo                                   |
| Estimate                     | stima                                           |
| Assignee                     | assegnatario                                    |
| Parent, child                | elemento padre, elemento figlio                 |
| Blocks, relates, duplicates  | blocca, correlato a, duplicato di               |
| Label                        | etichetta                                       |
| Space, page                  | spazio, pagina                                  |
| Publish                      | pubblicare                                      |
| Channel, direct message      | canale, messaggio diretto                       |
| Mention                      | menzione                                        |
| Agent                        | agente                                          |
| Steering                     | istruzioni                                      |
| Agent memory, note           | memoria, nota                                   |
| Session                      | sessione                                        |
| Crew, lead                   | squadra, coordinatore                           |
| Machine                      | macchina                                        |
| Claim, to claim, to release  | presa in carico, prendere in carico, rilasciare |
| Responsibility               | responsabilità                                  |
| Autonomy policy              | policy di autonomia                             |
| Dispatch                     | avvio automatico                                |
| Policy                       | policy                                          |
| Code host                    | host di codice                                  |
| Coding tool                  | strumento di sviluppo                           |
| Model, template              | modello, template                               |
| Connector, connection        | connettore, connessione                         |
| Attachment                   | allegato                                        |
| Keyboard shortcut            | scorciatoia da tastiera                         |
| Sign in, sign out, sign up   | accedere, uscire, registrarsi                   |
| Two-factor authentication    | autenticazione a due fattori                    |
| Blocker, major, minor        | bloccante, grave, minore                        |

English in Italian too: backlog, board, branch, bug, commit, epic, file, handle,
Inbox, link, merge (“eseguire il merge”), milestone, provider, pull request
(feminine), repository, sprint, task (masculine), team, token, webhook,
workspace, Definition of Ready, Definition of Done, and the names Assist,
Build, Autopilot, Litto and Lictory Intelligence.
