-- Single local workspace per isolated Knowledge database; no file backfill.
CREATE TABLE knowledge.local_workspace (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  created_at timestamptz NOT NULL CHECK (isfinite(created_at))
);
