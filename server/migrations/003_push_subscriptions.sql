-- Web Push subscriptions, one row per browser a fan has enabled.
-- An endpoint is unique per browser+service, so it is the natural key: a fan
-- re-enabling notifications on the same browser replaces its row rather than
-- accumulating duplicates.
--
-- This file was missing from the repository while the code that reads the table
-- had already merged, so a deployed instance failed every subscribe and
-- unsubscribe with `relation "push_subscriptions" does not exist`.
CREATE TABLE IF NOT EXISTS push_subscriptions(
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 match_id UUID REFERENCES matches(id) ON DELETE CASCADE,
 endpoint TEXT NOT NULL UNIQUE,
 p256dh TEXT NOT NULL,
 auth TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 last_success_at TIMESTAMPTZ,
 failures INT NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS push_subscriptions_match_idx
 ON push_subscriptions(match_id) WHERE match_id IS NOT NULL;
