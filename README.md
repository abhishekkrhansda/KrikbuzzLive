# Krikbuzz Live

A full-stack simulated cricket match centre: React/Vite/Tailwind, Express, PostgreSQL and native WebSockets. The backend owns every scoring decision. No real-world match data is implied.

## Run with Docker

1. `cp .env.example .env` and replace `JWT_SECRET` with a random 32+ character value.
2. `docker compose up --build`.
3. Open http://localhost:5173. The API is at http://localhost:4000/api/health.

## Run locally

Requires Node 22+ and PostgreSQL 16+. Create a database named `krikbuzz`, copy `.env.example` to `.env`, then:

```sh
npm install
npm run dev
```

Open http://localhost:5173. Migrations and the continuously running T20 demo start automatically. The delivery interval defaults to three seconds.

## Admin access

After signing up, promote your own local account with:

```sql
UPDATE users SET role='admin' WHERE email='you@example.com';
```

Sign in again to receive an admin JWT. Admin match creation, pause, resume and reset are authorized on the server.

## Tests

```sh
npm test
npm run build
```

The pure scoring tests cover T20/ODI limits, ten wickets, chases, results, extras and strike rotation. Integration tests should run against a disposable PostgreSQL instance.

## Production notes

Set a strong `JWT_SECRET`, a managed `DATABASE_URL`, explicit `CORS_ORIGIN`, and `VITE_API_URL` at frontend build time. Terminate TLS at the proxy. The simulator uses a PostgreSQL advisory lock to ensure only one backend worker generates balls. The WebSocket replay path is `/ws?matchId=<uuid>&since=<seq>`. Add Redis pub/sub before running multiple realtime instances; the advisory lock alone prevents duplicate simulation but does not distribute broadcasts between instances.

Optional AI: set `AI_API_KEY`, `AI_BASE_URL` and `AI_MODEL`. Verified rule-based match answers and template commentary work without an AI key. Never expose the AI key to Vite.
