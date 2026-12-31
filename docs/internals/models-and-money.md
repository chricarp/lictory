# Models and money

## Model connections

Organization settings lists the installation's model alongside the
organization's connections. Each organization refers to that model by a
scoped virtual connection ID. Only the server resolves its credentials.
Machine access starts off and the gateway checks the installation's
permission again on each call, including calls with outstanding grants.

The selected shared key, if any, serves Litto, analysis, summaries and
agents in Lictory. The SDK encodes requests and reads streams. The
gateway chooses the target, pins its address, checks hosts and supplies
the credential. The SDK cannot redirect a request to an address in its
input. Each connection has its own outage breaker.

- **An organization's connection** serves everyone's work. Administrators
  manage it.
- **A person's own connection** serves only what that person starts and steers
  alone, because provider terms do not let a company share it. Colleagues do
  not see it; an administrator sees its name and can end it. It goes when its
  owner leaves the organization.
- **The key never comes back.** It is encrypted for its row, decrypted only to
  call the provider, and taken out of everything a provider answers. A changed
  address needs the key again: otherwise whoever may edit the address could
  have the stored key sent to their own server.
- **A plan's login stays on its machine.** Lictory knows a serial and a state.
  A plan does one session at a time per machine. A machine lists only enabled
  plans for tools it runs, shared plans plus its owner's on a personal machine.
  A personal login on a shared machine goes through its owner's sign-in flow.

An agent uses the connection its owner chose. Without a choice, look for a
single compatible organization connection first. Only if none fits should
the requester's own connections count, and the installation's model only
when neither fits: its administrator turns it on for every organization at
once, and that must not make their choices ambiguous. Ambiguity needs a
person to choose.
Keep the gateway's choice of protocol in step with the coding tool on the
machine. A connection can offer several, but the tool is configured for one.
A failed connection never authorizes switching to a different one.

## The gateway

The coding tool in a sandbox gets a key of its own and the address
`/api/machine/model`. The key is stored as a hash and works while its attempt
does: a lease that holds, a deadline that has not passed, a machine that was
not revoked, a connection that is on. Open streams are checked every few
seconds and end at once when the attempt is revoked.

- Bytes pass unchanged; usage is read beside them. A call that breaks off is
  written down as an estimate, never as nothing.
- A call's row in `model_call` is the record a dead server leaves behind. The
  worker's `models` job turns expired ones into estimates.
- A request that may have reached the provider is never sent again: it may
  have been billed.
- The address that was checked is the address that is connected to, and
  redirects are refused. `MODELS_ALLOW_PRIVATE_NETWORKS` lets administrators'
  connections reach a private network; a person's own never does.
- Where an attempt's hosts are limited, tools that the provider would run on
  the web itself are refused, because they would go around the limit.
- A proxy in front of the API must neither buffer nor compress this path, and
  must let requests of up to 32 MB through.

A provider that fails several times, asks for a long wait, refuses the key or
has an account without credit pauses its connection for everyone; one session
tries it again when the pause ends. Which failures count is one rule for
machines and for Lictory's own calls (`gateway/failures.ts`). What Lictory
itself refuses never counts.

A process that stops begins no new call. It keeps the request until its calls
in flight are done and then answers 503: coding tools send it again by
themselves, but most give up long before a slow answer ends.

## Usage

Lictory counts what work used and shows it. Nothing here holds work back:
providers have limits of their own, and a plan has no price per token to set
one against.

One ledger covers calls through the gateway, Lictory's own calls and what
coding tools report. A short transaction opens the call before the provider
request; streaming needs no database write per token; settling writes the
call and the day's sums together, so the two cannot disagree, also after old
records are gone. A lost process leaves an open call to recover.

A call through the gateway is measured there. A plan's calls go past Lictory,
so the coding tool's own report counts instead, once, when no call of that
attempt passed the gateway. A report is cumulative: on readoption, raise the
existing record and its original day's sums by the difference. A lead without
a snapshot gets the part of the attempt total not covered by its helpers.

Cost is always at API prices, also for a plan: it says what the same tokens
cost through the vendor's API, so plans and keys compare. The interface calls
it an estimate. A price nobody knows is never zero: the call is counted as
unpriced and left out of the sum.

A record keeps the tool and team of its time; a later change of either moves
no past usage. The page's 24 hours come from the records, longer windows from
the days' sums in UTC. Administrators read everyone's usage. Others read what
they asked for, what their agents used and what their teams used; there a
teammate is part of a sum and never named.

A plan's own limits come from its vendor's program (`claude` and `codex`): the
machine asks in the sandbox that checks a sign-in, without a model call, and
sends the answer with its heartbeat. Neither question is a documented interface,
so an answer that looks different is no answer and the last one stays with its
time. Accounts are named only to whoever manages the plan.

Purpose distinguishes machine and hosted agents, Litto, analysis, summaries
and older session reports. Older reports use the session date. Missing
prices, people, projects and models stay unknown. The cost of a members-only
project the reader is not in counts in the totals, under "No project".
