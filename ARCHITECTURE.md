# Krikbuzz Live — Architecture

A simulated cricket match centre. A backend worker invents each delivery, scores it against the laws of cricket, stores it, and pushes it to every browser watching that match. There is no feed from real cricket — the simulator is the product.

## Diagram

```
                    ┌──────────────────────────────────────────────┐
   BROWSER          │  React 19 + Vite + Tailwind (static host)     │
                    │                                              │
                    │  TanStack Query ── REST /api/* ────────────┐ │
                    │  WebSocket ─────── /ws?matchId&since ────┐ │ │
                    │  Service worker ── offline shell, push ──┐│ │ │
                    └──────────────────────────────────────────┼┼─┼─┘
                                                               ││ │
                                              HTTPS / WSS      ││ │
                                                               ▼▼ ▼
                    ┌──────────────────────────────────────────────┐
   API PROCESS      │  Express (server/src/app.js)                  │
   (Render, xN)     │   auth · rate limit · validation · routes     │
                    │                                              │
                    │  ws server (realtime.js)                      │
                    │   rooms keyed by server+match                 │
                    │   replay: read balls > since, buffer live     │
                    │                                              │
                    │  Simulator worker (simulator.js)              │
                    │   advisory lock: ONE instance generates       │
                    │   setInterval → pure reducer → transaction    │
                    │                                              │
                    │  AI layer (ai.js, summary.js) — off-path,     │
                    │   verified facts only, always has a fallback  │
                    └───────┬───────────────────────────┬──────────┘
                            │                           │
                            ▼                           ▼
                 ┌────────────────────┐      ┌────────────────────────┐
                 │  PostgreSQL (Neon) │      │  Redis (Upstash)       │
                 │  source of truth   │      │  cross-instance pub/sub│
                 │  9 tables, 4 migs  │      │  optional — no-op      │
                 └────────────────────┘      │  without REDIS_URL     │
                                             └────────────────────────┘
                            │
                            ▼
                    Web Push (VAPID) ──▶ fan's device
```

Two constraints shape everything below. The API needs a persistent process because WebSockets cannot live in serverless functions. And the browser never computes a score — everything it renders arrived from the server.

## Data model

```
users ─────────────┐
  id, name, email (citext, unique), password_hash, role, created_at
  role ∈ {fan, admin}
                   │
                   ├──< predictions ──< matches
                   │     UNIQUE (match_id, user_id, innings, over_number)
                   │     bucket 0|1|2, actual_runs, points
                   │
                   ├──< chat_messages
                   │     match_id, user_id, name, body (1..300)
                   │
                   └──< push_subscriptions
                         UNIQUE (endpoint), match_id NULLABLE

matches ───────────┐
  id, title, format ∈ {T20, ODI}, team_a, team_b, venue
  status ∈ {live, complete}, simulator ∈ {running, paused, stopped}
  current_innings, last_seq, target, result, toss_*
                   │
                   ├──< innings  UNIQUE (match_id, number)
                   │     number 1|2, state JSONB, status, completed_at
                   │
                   ├──< balls    PRIMARY KEY (match_id, seq)
                   │     innings, data JSONB
                   │
                   ├──< match_events PRIMARY KEY (match_id, seq, type)
                   │
                   ├──< match_players
                   │     team, player, batting_order, is_captain
                   │
                   └──< simulator_logs  (match_id, level, message)

schema_migrations (name, applied_at, duration_ms)   ← the runner's ledger
```

**Constraints that carry real weight**

- `balls` is unique on `(match_id, seq)`. A delivery can never be stored twice, and the sequence is gap-free by construction.
- `predictions` is unique on `(match_id, user_id, innings, over_number)`. A fan cannot double-pick an over even if two requests race.
- Every child row cascades from `matches` or `users`, so deleting a match cleans up its innings, balls, events and chat.
- Match and innings state live in JSONB. That keeps the shape flexible at the cost of per-column typing — the figures are validated in the reducer, not by the schema.

**Why JSONB for state, tables for events.** The scoreboard is read whole and written whole, so a document suits it. Deliveries are append-only and need range queries by sequence, so they are rows with an index on `(match_id, seq)`. The score is always *derived* from those rows, never incremented alongside them.

## Request path

Opening a match does three things at once. Query fetches the match and its recent balls over HTTP. A WebSocket connects to `/ws?matchId=…&since=<lastSeq>`. The header, score hero, recent-balls row and all seven tabs render from that one state object, so there is a single source of truth per screen.

## The scoring engine

`cricket.js` is a **pure reducer**: state plus an outcome returns a new state. No I/O, no hidden randomness — which is why the rules are testable in milliseconds and why no code path can mutate a score outside it.

Outcomes come from a weighted table rather than a uniform pick, so a score reads like cricket: dots and singles common, sixes and wickets rare.

The rules that actually bite:

- **Wides and no-balls** add runs without consuming a legal ball, and can never be caught, bowled, LBW or stumped.
- **Byes and leg-byes** are legal deliveries but are not charged to the bowler.
- **Strike rotation** on odd runs, and again at the end of each over.
- **Bowler changes** every over; the same bowler cannot bowl two consecutive overs.
- **A maiden** requires six legal balls with zero total runs.
- **A run-out** is not credited to the bowler.
- **Innings close** on ten wickets, the format's ball limit (120 T20 / 300 ODI), or the chase passing the target.

## The simulator

Each tick is one delivery inside a transaction: `SELECT … FOR UPDATE` on the match and innings rows, apply the reducer, insert into `balls` and `match_events`, advance `last_seq`, settle the over's predictions if it completed, handle the innings transition, compute the result when the second innings ends, and broadcast.

Three safeguards:

- A **PostgreSQL advisory lock** (`pg_try_advisory_lock(782347)`) means only one instance ever generates deliveries. A second logs *Simulator already running elsewhere; this worker stands down*.
- A **`ticking` flag** stops a slow tick overlapping the next.
- Rows are read **`FOR UPDATE`**, so the score is derived from stored events rather than incremented alongside them.

AI commentary and innings summaries run on the `void` path — deliberately not awaited — so a slow or dead model can never delay a ball.

## Replay: how a reconnecting fan gets missed balls

Every delivery carries a per-match `seq` that only increases. A reconnecting client sends the last one it saw:

```
/ws?matchId=<id>&since=185
```

The server replays every ball after 185 from `balls`, in order. The interesting part is the race this closes: while replay is reading from Postgres, live balls keep arriving. If the server simply replayed and then switched to live, a ball generated *during* the query would be lost.

So during replay the socket **buffers** incoming balls instead of sending them. When the query finishes, the buffer is sorted and anything already delivered is filtered out by a `seq <= lastSent` guard. That gives ordering, no duplicates and no gaps — and the client applies the same rule, ignoring any `seq` it has already seen.

## Cross-instance fan-out

`events.js` publishes every ball, chat message and state change to Redis and feeds received events to each instance's own sockets, so a browser on instance B receives a ball generated by instance A.

Two details: the subscriber is a **separate client** from the publisher, because a `duplicate()` of an unconnected client can end up with a subscription that never fires. And envelopes carry an origin instance id so a receiver can skip its own publish — with `KRIKBUZZ_DELIVER_OWN_EVENTS=1` for the single-process case where that skip would delete the very event under test.

Without `REDIS_URL` the bus is a no-op and the process stays single-instance.

## AI: how invented statistics are prevented

The model is never the source of a number. Two paths, and only one involves an LLM.

**Ask the Match.** `verifiedAnswer()` answers nine question shapes directly from the match state — top scorer, current batter, run rate, wickets, target, runs required, best bowler, partnership, previous over. If the question matches one, no model call happens at all. Anything else goes to the model with the verified state attached, and the response carries `verified: true` or `false`.

**Innings summary.** `summary.js` computes the facts locally first — highest-scoring over from stored balls, top scorer and best bowler from the figures, exactly three highlights — and the model is asked to phrase them, not supply them. If it returns nothing usable, `fallbackSummary()` supplies the deterministic text.

Two failure modes are closed deliberately: an AI outage cannot fabricate, because `aiText()` returns its fallback on any error and the verified path never calls it; and no answer depends on a model being available.

`aiText()` also reads the body **as text and parses only if it is JSON**, because a rate-limited provider returns plain text and calling `.json()` on it surfaced a parse error instead of the fallback.

## Trade-offs

Each of these was a decision, not an accident, and each has a cost.

**In-process replay buffering over Redis Streams.** The buffer is per-socket and lives in memory, which is simple and exactly correct for one instance. Across instances, a socket reconnecting to instance B replays from Postgres — that part is fine — but live events arriving during the replay come from the bus, where a disconnected consumer drops messages. Redis Streams with a consumer group would close that; the cost is a second stateful dependency and offset management.

**A pure reducer over an ORM-shaped engine.** State transitions are a plain function, so 55 tests run in under a second with no database. The cost is that persistence is hand-written SQL, and a schema change means touching the queries rather than a model definition.

**JSONB state over normalised scorecard tables.** The scoreboard is read and written whole, so a document is simpler and fewer round-trips. The cost is no per-column constraints on batting figures, and no ability to query "all innings where a batter scored 50" without casting JSON.

**An advisory lock over a dedicated worker process.** One line of SQL guarantees a single generator no matter how many instances boot. The cost is that the generating instance is also serving HTTP, so a heavy tick competes with request handling on the same event loop.

**Per-instance rate limiting over shared state.** `express-rate-limit` in memory needs no infrastructure. The cost: behind a load balancer with N instances, the effective limit is N × the configured value, so it under-counts.

**`void` for AI calls over a queue.** A slow model cannot delay a ball, which is the property that matters most. The cost is that a failed call is invisible unless you watch the terminal, and there is no retry — commentary simply stays on the template line.

**A static frontend on Vercel over serving it from the API.** Static hosting is free, cached at the edge, and deploys independently. The cost is two origins, which is why `CORS_ORIGIN` must be exact, why `VITE_API_URL` and `VITE_WS_URL` are baked in at build time, and why there is no `/api` proxy in production the way Vite provides one locally.

**Keyword moderation as the floor with an optional model above it.** It is deterministic, free, fast and cannot be talked around by a model outage. The cost is that it is a list — it misses novel abuse, and the normalisation that catches `sh1t` and `FUUUCK` is also what makes a term list necessary rather than sufficient.

**Polling plus a socket, rather than one or the other.** The socket carries balls; Query polls for slow-changing things like the leaderboard and the chat history. The cost is duplicated traffic, which is what starved the API at the original 180-requests-per-minute limiter.

**A match-agnostic push subscription over a per-match one.** Alerts survive the demo restarting a match every few minutes, which is what a fan actually wants. The cost is that a fan is notified for any live match, not only the one on screen.

## Known limits

Stated plainly, because a green suite should not imply more than it proves.

- The 50-client measurement is **50 sockets in one process**, not 50 browsers across a network, and there is no connection cap.
- Cross-instance replay uses in-process buffering; a true multi-instance replay guarantee wants Redis Streams.
- Rate-limit state is per-instance, so several instances under-count.
- No test for many clients reconnecting at once — a reconnect storm is likelier to take the API down than a single busy match.
- Voice recognition exists in Chrome and Edge only; push and voice both need a secure context.
- Chat moderation is keyword-based with an optional model layer, which runs only when a key is configured.
- Accessibility has never been exercised with a screen reader; the markup is in place, the experience is unverified.
- The Neon credential used during development appeared in a chat log and should be rotated before any real use.

## Why some things are the way they are

Five real faults found during the build, each with how it was diagnosed. In review, this section usually does more work than the diagram.

- **The AI client resolved to `undefined`.** `web-push` exposes its client on the module namespace, not `.default`, so every send reported success while doing nothing. Fixed by trying all interop shapes and logging loudly when the package loads without a usable method.
- **The service worker shipped without its `push` handler.** Pushes were sent and accepted, but the worker had no listener, so the browser used its default handling — a notification only appeared when away from the tab. Found by inspecting the **served** file rather than the one on disk.
- **A migration existed locally but was never committed.** The table had been created by hand, so every local test passed while a deployed instance failed every subscribe with `relation "push_subscriptions" does not exist`. A feature's files can be split across commits, and the missing piece is invisible until it runs somewhere fresh.
- **`scrollIntoView` is missing in some mobile WebViews.** Calling it unguarded threw during a render and unmounted the whole match centre — a black chat tab on mobile and tablet, fine on a laptop. Optional-calling it makes a missing implementation a no-op.
- **A `postinstall` that installed itself.** `npm install` in a workspace runs the hook, which ran `npm install` again. An install location is a dependency question, not a lifecycle-script one.

The recurring method behind finding all five: when a symptom is vague, **instrument it**. Counting the envelopes a probe socket received ended a four-round guessing loop in one step, and reading the file the browser actually received — rather than the one on disk — found the worker bug.
