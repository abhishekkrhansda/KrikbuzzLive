# Krikbuzz Live — Architecture

A simulated cricket match centre: a backend worker invents each delivery, scores it against the laws of cricket, stores it, and pushes it to every browser watching that match. There is no feed from real cricket — the simulator is the product.

## System shape

```
  Vite build (Vercel, static)        Express + ws (Render, long-lived)
  ───────────────────────────        ───────────────────────────────
  React 19 + Tailwind                REST  /api/*
  TanStack Query       ── HTTPS ──▶  WS    /ws?matchId&since
  Service worker                     Simulator worker (setInterval)
          │                                  │
          │                          PostgreSQL (Neon)
          │                          Redis (Upstash) — cross-instance bus
          │                                  │
          └──────── Web Push ◀── VAPID ──────┘
```

Two constraints shape every choice below. The API needs a persistent process because WebSockets cannot live in serverless functions. And the browser must never compute a score — everything it renders arrived from the server.

## Request path

Opening a match does three things at once. TanStack Query fetches the match and its recent balls over HTTP. A WebSocket connects to `/ws?matchId=…&since=<lastSeq>`. The header, score hero, recent-balls row and all seven tabs render from that one state object, so there is a single source of truth per screen.

## The scoring engine

`server/src/cricket.js` is a **pure reducer**: state plus an outcome returns a new state. No I/O, no hidden randomness — which is why the rules are testable in milliseconds and why no code path can mutate a score outside it.

Outcomes come from a weighted table rather than a uniform pick, so a score reads like cricket: dots and singles common, sixes and wickets rare.

The rules that actually bite, all enforced in the reducer:

- **Wides and no-balls** add runs without consuming a legal ball, and can never be caught, bowled, LBW or stumped.
- **Byes and leg-byes** are legal deliveries but are not charged to the bowler.
- **Strike rotation** on odd runs, and again at the end of each over.
- **Bowler changes** every over, and the same bowler cannot bowl two consecutive overs.
- **A maiden** requires six legal balls with zero total runs.
- **A run-out** is not credited to the bowler.
- **Innings close** on ten wickets, the format's ball limit (120 for T20, 300 for ODI), or the chase passing the target.

## Persistence

PostgreSQL is the source of truth. Nine tables across four numbered migrations, applied by `server/src/migrate.js` — each file runs inside a transaction, so a failure rolls back completely and records nothing, and the next boot retries rather than resuming half-applied.

| Migration | Purpose |
|---|---|
| `000_extensions.sql` | `pgcrypto` and `citext`, required before `001` uses `gen_random_uuid()` and `CITEXT` |
| `001_init.sql` | `users`, `matches`, `innings`, `balls`, `predictions`, `chat_messages`, `match_events`, `simulator_logs` |
| `002_add_match_players.sql` | `match_players`, plus `toss_winner`/`toss_decision` via `ADD COLUMN IF NOT EXISTS` |
| `003_push_subscriptions.sql` | Web Push subscriptions, keyed on `endpoint` |

The constraints that carry real weight: `balls` is unique on `(match_id, seq)` so a delivery can never be stored twice, and `predictions` is unique on `(match_id, user_id, innings, over_number)` so a fan cannot double-pick an over.

## The simulator

`server/src/simulator.js` ticks on an interval (3 s by default, `DEMO_INTERVAL_MS`). Each tick is one delivery inside a transaction: `SELECT … FOR UPDATE` on the match and innings rows, apply the reducer, insert into `balls` and `match_events`, advance `last_seq`, settle the over's predictions if it completed, handle the innings transition, compute the result when the second innings ends, and broadcast.

Three safeguards:

- A **PostgreSQL advisory lock** (`pg_try_advisory_lock(782347)`) means only one instance ever generates deliveries. A second instance logs *Simulator already running elsewhere; this worker stands down*.
- A **`ticking` flag** stops a slow tick overlapping the next.
- The match and innings rows are read `FOR UPDATE`, so the score is derived from stored events rather than incremented alongside them.

AI commentary and innings summaries run on the `void` path — deliberately not awaited — so a slow or dead model can never delay a ball reaching a screen.

## Real-time, and the replay guarantee

Every delivery carries a per-match `seq` that only increases. A reconnecting client sends the last one it saw:

```
/ws?matchId=<id>&since=185
```

The server replays every ball after 185 from `balls`, in order. The interesting part is the race this closes: while replay is reading from Postgres, live balls keep arriving. If the server simply replayed and then switched to live, a ball generated *during* the query would be lost. So during replay the socket buffers incoming balls instead of sending them; when the query finishes, the buffer is sorted and any ball already delivered is filtered out by a `seq <= lastSent` guard.

That gives ordering, no duplicates and no gaps — and the client applies the same rule, ignoring any `seq` it has already seen.

Rooms are keyed by WebSocket server as well as match, so one module instance can serve two servers. That is what makes the two-instance tests possible.

## Cross-instance fan-out

`server/src/events.js` publishes every ball, chat message and state change to Redis and feeds received events to each instance's own sockets, so a browser on instance B receives a ball generated by instance A.

Two details worth knowing. The subscriber is a **separate client** from the publisher, because a `duplicate()` of an unconnected client can end up with a subscription that never fires. And envelopes carry an origin instance id so a receiver can skip its own publish — with `KRIKBUZZ_DELIVER_OWN_EVENTS=1` for the single-process case where that skip would delete the very event under test.

Without `REDIS_URL` the bus is a no-op and the process stays single-instance.

## HTTP API

All routes live in `server/src/app.js`.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/health` | — | `{status:'ok'}` |
| POST | `/api/auth/signup`, `/login` | — | returns `{token, user}` |
| GET | `/api/matches` | — | live and recent matches |
| GET | `/api/matches/:id/balls?since=` | — | every ball after `since`, ordered |
| GET | `/api/matches/:id/scorecard` | — | both innings, extras, fall of wickets |
| POST | `/api/matches/:id/predictions` | fan | `{innings, over, bucket}` |
| GET | `/api/matches/:id/leaderboard` | — | live aggregate |
| GET/POST | `/api/matches/:id/chat` | fan | `{text}`; 429 on rate limit, 422 on moderation |
| POST | `/api/matches/:id/ask` | fan | `{question}` → `{answer, verified}` |
| GET/POST | `/api/push/public-key`, `/subscribe`, `/unsubscribe` | fan | Web Push |
| POST | `/api/matches/:id/simulate` | **admin** | `{action}` |

`app.set('trust proxy', 1)` because Render terminates TLS in front — without it every request looks like it came from one internal address and the rate limiter cannot tell visitors apart.

Route inputs pass through `z.preprocess` shims in `contracts.js` that accept both the documented field names (`over`, `bucket: "0-5"`, `text`) and the legacy ones, so older clients keep working.

## Authentication and roles

bcrypt at cost 12, JWTs valid seven days carrying `sub`, `name` and `role`. The role is re-checked server-side on every admin route, so a fan receives 403 from `/simulate` rather than relying on the UI to hide it.

## Predictions

Locked at the over boundary inside a transaction: rejected unless the client is predicting the *next* over and `legalBalls % 6 === 0`. Settled when the over completes — exact bucket 10 points, adjacent 3, otherwise 0 — and the leaderboard is a live SQL aggregate rather than a cached array.

## AI, and how invented statistics are prevented

The model is never the source of a number. There are two paths, and only one involves an LLM.

**Ask the Match.** `verifiedAnswer()` answers nine question shapes directly from the match state — top scorer, current batter, run rate, wickets, target, runs required, best bowler, partnership, previous over. If the question matches one of those, no model call happens at all. Anything else is passed to the model with the verified state attached, and the response carries `verified: true` or `false` so the path that answered is observable rather than assumed.

**Innings summaries.** `summary.js` computes the facts locally first — the highest-scoring over from the stored balls, the top scorer and best bowler from the figures, exactly three highlights — and the model is asked to phrase them, not to supply them. If it returns nothing usable, `fallbackSummary()` supplies the deterministic text.

Two failure modes are closed deliberately: an AI outage cannot fabricate, because `aiText()` returns its fallback on any error and the verified path never calls it; and no answer depends on a model being available.

`aiText()` also reads the response body **as text and parses only if it is JSON**, because a rate-limited provider returns plain text and calling `.json()` on it surfaced a parse error to the user instead of the fallback.

## Web Push

`push.js` resolves the `web-push` client across CommonJS interop shapes — on this Node the client sits on the module namespace, and taking only `.default` made every send a silent no-op that still reported success.

`notifyWicket()` selects subscriptions for the match **or** match-agnostic ones, because the demo creates a fresh match every few minutes and a match-pinned subscription would be orphaned. Rows the push service reports as gone (404/410) are deleted; other failures are counted and kept, so a transient outage does not unsubscribe a fan. A successful send logs the subscriber count, so a working push is distinguishable from silence.

Browsers require a secure context for Web Push: HTTPS or `localhost`, never a LAN address.

## Chat moderation

Input is normalised **before** matching — zero-width characters stripped, leet substitutions mapped to letters, non-letters removed, repeated letters collapsed — so `sh1t`, `f u c k` and `FUUUCK` are all caught. Links and phone numbers count as spam. An optional model layer sits on top, and the local filter is the floor: an AI outage can never approve a message.

Rate limit is 5 messages per 10 seconds keyed by user id.

## Front end

- `main.jsx` — providers, router, service-worker registration.
- `pages/MatchCentre.jsx` — the main page: match fetch, socket, `liveBalls` folding, header, score hero, seven tabs, and the tab components inline.
- `pages/Home.jsx`, `AuthPage.jsx`, `Admin.jsx`.
- `components/` — `Layout`, `UI`, `OfflineBanner`, `WicketAlerts`, `VoiceInput`.
- `lib/api.js` — `API_BASE` plus a fetch wrapper carrying the Bearer token.
- `lib/push.js`, `lib/voice.js` — browser capabilities that report a reason rather than throwing.
- `public/sw.js` — cache-first shell, network-first `/api/matches` with a cache fallback, plus the `push` and `notificationclick` handlers.

Two environment variables are baked in at build time and cannot be changed afterwards: `VITE_API_URL` (`https://…`) and `VITE_WS_URL` (`wss://…`).

## Testing

**Unit — 55 tests, no database.** The pure reducer covers over limits, ten wickets, chases, extras, legal-ball counting, strike and bowler rotation, maidens, run-out attribution and result margins. Plus contract fixtures, moderation normalisation, migration ordering and rollback, summary figures, and the AI and push fallbacks.

**Integration — needs PostgreSQL.** `api.test.js` walks every endpoint with a real token. `multiclient.test.js` opens two sockets and asserts identical ordered sequences plus a late joiner backfilling. `crossinstance.test.js` runs two servers in one process over Redis. `twoinstance.test.js` spawns two real processes. `load50.test.js` opens 50 sockets and measures per-client latency from each ball's own timestamp.

The integration files must run with `--test-concurrency=1`: they share one database and each begins by truncating it.

**Measured:** 50 clients, 10 balls, 500 deliveries — mean 15 ms, p95 25 ms, max 27 ms, against a 1 s budget.

## Known limits

Stated plainly, because a green suite should not imply more than it proves.

- The 50-client measurement is 50 sockets in one process, not 50 browsers across a network, and there is no connection cap.
- Cross-instance replay uses in-process buffering; a true cross-instance replay guarantee would want Redis Streams with a consumer group rather than pub/sub.
- Rate-limit state is per-instance, so a load balancer with several instances under-counts.
- Voice recognition exists in Chrome and Edge only, and push and voice both need a secure context.
- Chat moderation is keyword-based with an optional model layer; the AI layer runs only when a key is configured.
- No load test beyond 50 sockets, and no `ALTER` migration path beyond the numbered files.

## Why some things are the way they are

Each of these was a real fault found during the build, and each is a question worth being able to answer.

- **The AI client resolved to `undefined`.** The package exposes its client on the namespace, not `.default`, so every send reported success while doing nothing. Fixed by trying all interop shapes and logging loudly when the package loads without a usable method.
- **The service worker shipped without its `push` handler.** Pushes were sent and accepted, but the worker had no listener, so the browser used its default handling — a notification only appeared when away from the tab. Found by inspecting the *served* file rather than the one on disk.
- **A migration existed locally but was never committed.** The table had been created by hand, so every local test passed while a deployed instance failed every subscribe. A feature's files can be split across commits, and the missing piece is invisible until it runs somewhere fresh.
- **`scrollIntoView` is missing in some mobile WebViews.** Calling it unguarded threw during a render and unmounted the whole match centre — a black chat tab on mobile and tablet, fine on a laptop. Optional-calling it makes a missing implementation a no-op.
- **A `postinstall` that installed itself.** `npm install` in a workspace runs the hook, which ran `npm install` again. An install location is a dependency question, not a lifecycle-script one.

The recurring method behind finding all five: when a symptom is vague, instrument it. Measuring the number of envelopes a probe socket received ended a four-round guessing loop in one step, and reading the file the browser actually received — rather than the one on disk — found the worker bug.
