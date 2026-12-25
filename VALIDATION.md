# Validation status

Verified in the build sandbox on 2026-12-24:

- All 19 Node unit tests pass.
- Every backend source file passes `node --check`.
- Tests cover T20/ODI limits, wickets, chases, result margins, extras, legal-ball counting, strike and bowler rotation, maidens, new batters, run-out attribution, prediction buckets/points and event replay deduplication.

Not verified in this sandbox (the executables are unavailable):

- `npm install` and Vite production build.
- PostgreSQL migrations and transactional integration tests.
- Live WebSocket multi-client/reconnection tests.
- Browser testing at mobile, tablet and desktop widths.
- External AI calls.

Before deployment, run those checks using the README instructions. The application is source-complete scaffolding, not a certified production deployment.
