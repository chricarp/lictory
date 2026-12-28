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
- A call's row in `model_call` is both its budget hold and the record a dead
  server leaves behind. The worker's `models` job turns expired ones into
  estimates.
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

## Shared usage

The same budget admission and ledger cover machine calls and calls in
Lictory. A short transaction reserves the cost before a provider request.
Streaming needs no database write per token. Settlement releases the hold,
writes the call and updates the daily total together. A lost process leaves
a recoverable hold. A coding tool's running report lives only until its
attempt ends and is counted once when there is no gateway measurement.

Purpose distinguishes machine and hosted agents, Litto, analysis, summaries
and older session reports. Older reports use the session date. Missing
prices, people, projects and models stay unknown. The cost of a members-only
project the reader is not in counts in the totals, under "No project".

## Budgets

A budget limits dollars, tokens or both per UTC day or month, for the
organization, one project or one agent. It holds before a call is made: what
is spent and what calls in flight may still spend must be below every limit
that applies. Near a limit calls take turns, so a budget is passed by at most
one call.

An unknown price is never zero. Under a cost budget, work whose price nobody
knows waits and says which price is missing. Without one it runs, and reports
count it as unpriced. The day's sums are written with each record, so budgets
and reports cannot disagree, also after old records are gone.

A coding tool reports cumulative usage. On readoption, raise the existing
record and its original day's totals by the difference. A lead without a
snapshot gets the part of the attempt total not covered by its helpers.
