-- Adds per-match squads. Demonstrates the ALTER path: existing matches keep
-- working with no rows here, and the simulator falls back to its default XI.
CREATE TABLE IF NOT EXISTS match_players(
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 match_id UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
 team TEXT NOT NULL,
 player TEXT NOT NULL,
 batting_order INT,
 is_captain BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(match_id,team,player)
);

CREATE INDEX IF NOT EXISTS match_players_match_idx ON match_players(match_id,team);

-- Existing installs may predate these columns; IF NOT EXISTS keeps it idempotent.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS toss_winner TEXT;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS toss_decision TEXT
 CHECK (toss_decision IN ('bat','bowl'));

-- Simulator log rows were never indexed and the admin panel reads by recency.
CREATE INDEX IF NOT EXISTS simulator_logs_created_idx
 ON simulator_logs(created_at DESC);
