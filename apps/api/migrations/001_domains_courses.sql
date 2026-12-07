CREATE SCHEMA knowledge;

CREATE TABLE knowledge.domains (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  name_key text NOT NULL,
  description text NOT NULL CHECK (char_length(description) <= 4000),
  goal text NOT NULL CHECK (char_length(goal) <= 4000),
  revision integer NOT NULL CHECK (revision >= 1),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX domains_created_idx ON knowledge.domains (created_at DESC, id DESC);
CREATE INDEX domains_name_key_idx ON knowledge.domains (name_key);

CREATE TABLE knowledge.courses (
  id uuid PRIMARY KEY,
  domain_id uuid NOT NULL REFERENCES knowledge.domains(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  name_key text NOT NULL,
  level text NOT NULL CHECK (level IN ('beginner', 'intermediate', 'advanced', 'expert')),
  description text NOT NULL CHECK (char_length(description) <= 4000),
  goal text NOT NULL CHECK (char_length(goal) <= 4000),
  revision integer NOT NULL CHECK (revision >= 1),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (domain_id, name_key)
);

CREATE INDEX courses_domain_created_idx ON knowledge.courses (domain_id, created_at DESC, id DESC);
