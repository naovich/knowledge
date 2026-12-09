-- One settings row per isolated local Knowledge pilot database; no file backfill.
CREATE TABLE knowledge.learning_preferences (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 4096),
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  updated_at timestamptz NOT NULL CHECK (isfinite(updated_at))
);
