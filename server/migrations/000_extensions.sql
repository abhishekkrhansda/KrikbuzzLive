-- Extensions must exist before any later migration uses them: 001 relies on
-- gen_random_uuid() (pgcrypto) for its UUID defaults and on citext for the
-- users.email column. Running this first keeps a brand-new database working.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
