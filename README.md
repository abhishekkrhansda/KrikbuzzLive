# Krikbuzz Live

A simulated cricket match centre: a backend worker invents each delivery, scores it against the laws of cricket, stores it, and pushes it to every browser watching that match. There is no feed from real cricket — the simulator is the product.

React 19 + Vite + Tailwind on the front, Express + PostgreSQL + native WebSockets on the back, with an optional AI layer for commentary and match questions.

---

## Setup

### Option A — local (Node 22+, PostgreSQL 16+)

```sh
cp .env.example .env          # then edit .env, see the notes below
createdb krikbuzz             # or point DATABASE_URL at any empty database
npm install
npm install --prefix server   # the server installs its own dependencies
npm run dev
```

Open http://localhost:5173. Migrations and the continuously running T20 demo start automatically with the API. The delivery interval defaults to three seconds (`DEMO_INTERVAL_MS`).

Redis is optional locally: without `REDIS_URL` the cross-instance bus is a no-op and the process stays single-instance.

### Option B — Docker

```sh
cp .env.example .env
docker compose up --build
```

Set a real `JWT_SECRET` first (see below); the API refuses to start without one of at least 32 characters.

### Running the pieces separately

```sh
npm run dev:api     # or: npm run dev --prefix server
npm run dev:web     # or: npm run dev --prefix web
```

### Tests

```sh
npm test                                     # 55 unit tests, no database needed
npm run build --prefix web                   # production build
```

Integration tests need a **disposable** database — they truncate `users` and `matches` at startup:

```sh
createdb krikbuzz_test
TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/krikbuzz_test" \
  npm run test:integration --prefix server
```

The integration files must run with `--test-concurrency=1` (already set in the script): they share one database.

| Script | What it runs |
|---|---|
| `npm test` | 55 unit tests — scoring, contracts, moderation, migrations, summary, AI and push fallbacks |
| `test:integration` | `api`, `multiclient`, `crossinstance` |
| `test:load` | 50 WebSocket clients with per-client latency measurement |
| `test:twoinstance` | two real API processes sharing one Redis |

---

## `.env` keys

| Key | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | `postgresql://…`. Append `?sslmode=require` for managed providers. |
| `JWT_SECRET` | yes | **At least 32 characters.** Generate with `openssl rand -hex 32`. |
| `PORT` | no | Default `4000`. |
| `CORS_ORIGIN` | yes in production | Comma-separated list. Must match the browser's origin character for character. |
| `DEMO_INTERVAL_MS` | no | Milliseconds per delivery. Default `3000`; `1000` makes the demo brisk. |
| `REDIS_URL` | no | Set it to enable cross-instance fan-out. Without it, single instance. |
| `KRIKBUZZ_DELIVER_OWN_EVENTS` | no | `1` only for a single process hosting two servers (the test suite). |
| `AI_API_KEY` | no | Any OpenAI-compatible provider. Without it, template commentary and rule-based answers. |
| `AI_BASE_URL` | no | e.g. `https://api.groq.com/openai/v1`. |
| `AI_MODEL` | no | Must be a model the key can actually use — check `GET {AI_BASE_URL}/models`. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | no | Needed for Web Push. Generate with `npx web-push generate-vapid-keys`. |
| `VAPID_SUBJECT` | no | A real `mailto:` address. |
| `VITE_API_URL` | build time | `https://your-api` — baked in by Vite, so a redeploy is required after changing it. |
| `VITE_WS_URL` | build time | `wss://your-api` — **`wss`, not `https`**, or the socket silently fails. |

`.env.example` in the repository root is the template.

### Generating secrets

```sh
openssl rand -hex 32                                  # JWT_SECRET
npx web-push generate-vapid-keys                      # VAPID pair
```

Never commit `.env`, and never put `AI_API_KEY` in a `VITE_`-prefixed variable — anything with that prefix is shipped to the browser.

---

## Test logins

There are no seeded accounts. Create one in the app at `/signup`, then promote it if you need admin:

```sql
UPDATE users SET role = 'admin' WHERE email = 'you@example.com';
```

Sign in again to receive a token carrying the new role — the role lives in the JWT, so an existing session keeps the old one.

**Admin unlocks:** creating a match, and pause / resume / reset on the simulator (`POST /api/matches/:id/simulate`). Fans receive 403 from that endpoint; the check is server-side, not in the UI.

For a quick throwaway account on a local database:

```sh
EMAIL="fan+$(date +%s)@example.test"
curl -s -X POST http://localhost:4000/api/auth/signup \
  -H 'Content-Type: application/json' \
  -d "{\"name\":\"Test Fan\",\"email\":\"$EMAIL\",\"password\":\"a-secure-test-password\"}"
```

That returns `{token, user}`; use the token as `Authorization: Bearer <token>`.

---

## Features

**Match centre** — live score with runs, wickets, overs and current run rate, derived from stored deliveries; the last six balls; a seven-tab centre covering live, scorecard, commentary, predictions, leaderboard, fan chat and Ask the Match.

**Scoring engine** — a pure reducer over the laws of cricket: wides and no-balls without a legal ball, byes and leg-byes not charged to the bowler, strike rotation, bowler changes, maidens, run-out attribution, innings closing on ten wickets or the over limit, and the chase ending on target.

**Simulator** — one delivery every three seconds (configurable), running on the server and independent of any open browser. A PostgreSQL advisory lock keeps a single worker generating; innings transition and the result are automatic.

**Real-time** — WebSocket fan-out with a per-match sequence number, and reconnect replay: a client sends its last sequence and receives everything it missed, in order, before live traffic resumes.

**Predictions** — an over's run bucket before it starts, locked at the over boundary, one entry per fan per over, scored 10 for exact and 3 for adjacent, with a live leaderboard.

**Fan chat** — per-match room, rate limited to five messages per ten seconds, with moderation returning the reason a message was rejected.

**AI** — commentary for every ball, grounded answers to match questions, and a three-highlight innings summary. All three run off the scoring path, all have local fallbacks, and none can invent a figure that isn't in the stored data.

**Accounts** — email and password auth with bcrypt, JWT sessions, and fan/admin roles enforced on the server.

**Wicket alerts** — Web Push notifications when a wicket falls, arriving even when the tab is closed.

**Installable and offline** — a service worker caches the app shell and the last scorecard read, so the score is still readable with no connection.

**Voice** — ask a question by voice in the Ask tab, in browsers that support speech recognition.

---

## AI usage log

Read this as the honest record of what the model does and does not do.

**Where a model is called**

| Call site | Trigger | Failure behaviour |
|---|---|---|
| Commentary | Every delivery, on the `void` path | Falls back to the generated template line; the ball is already on screen |
| Ask the Match | Only questions outside the nine verified shapes | Falls back to "I cannot determine that from the available match data." |
| Innings summary | When an innings closes, on the `void` path | Falls back to the deterministic summary from stored figures |
| Chat moderation | Optional layer above the local filter | Local filter is the floor; an outage never approves a message |

**Where a model is never called**

- Top scorer, current batter, run rate, wickets, target, runs required, best bowler, partnership, previous over. These are answered from the scorecard in `verifiedAnswer()`. The response carries `verified: true` so you can tell which path answered.
- The three innings highlights. `summary.js` computes them from stored balls; the model is only allowed to phrase them.

**Provider notes**

- Configured for an OpenAI-compatible endpoint. Groq is what was used: `AI_BASE_URL=https://api.groq.com/openai/v1`, `AI_MODEL=openai/gpt-oss-20b`.
- Model availability is account-specific. `GET {AI_BASE_URL}/models` with the key is authoritative; a model name that returns 404 will make every AI call fail quietly into its fallback.
- `llama-3.3-70b-versatile` returned 404 on the account used here, which meant commentary was template text and out-of-pattern answers fell back — while the app looked entirely healthy.

**Cost and rate limits**

- At `DEMO_INTERVAL_MS=1000` the commentary path fires one request per ball — 60 a minute. That repeatedly exhausted a free tier, and a rate-limited provider returns **plain text**, not JSON, so `aiText()` reads the body as text and parses only if it is JSON. Before that fix the parse error surfaced to the user.
- Raising the interval to `3000` cuts AI traffic to a third with no visible difference in the demo.

**Guardrails**

- The model is given verified facts and instructed to use only those. It is never the source of a number on screen.
- No AI failure reaches the user as an error: every call site has a local fallback, and all three run off the scoring path so a slow or dead model cannot delay a ball.
- `AI_API_KEY` stays server-side. It is never exposed to Vite.

---

## Deployment

Frontend on a static host (Vercel), API on a long-lived process host (Render, Fly, Railway) because WebSockets cannot live in serverless functions, PostgreSQL on a managed provider (Neon), Redis optional (Upstash).

Two things that catch people: `VITE_API_URL` and `VITE_WS_URL` are baked in at build time, so changing them requires a redeploy; and `CORS_ORIGIN` on the API must list the frontend's origin exactly, including every Vercel preview domain you actually browse.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the system works and what its limits are.
