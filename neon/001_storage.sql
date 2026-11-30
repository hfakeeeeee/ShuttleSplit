CREATE SCHEMA IF NOT EXISTS shuttlesplit_private;
REVOKE ALL ON SCHEMA shuttlesplit_private FROM PUBLIC;
CREATE TABLE IF NOT EXISTS shuttlesplit_private.documents(
 path text PRIMARY KEY, data jsonb NOT NULL, source_fields jsonb,
 version bigint NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shuttlesplit_private.accounts(uid text PRIMARY KEY,email text UNIQUE,disabled boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS shuttlesplit_private.sessions(token_hash text PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('editor','diagnostics')),uid text,email text,expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS shuttlesplit_private.imports(checksum text PRIMARY KEY,document_count integer NOT NULL,imported_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE shuttlesplit_private.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE shuttlesplit_private.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE shuttlesplit_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE shuttlesplit_private.imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA shuttlesplit_private FROM PUBLIC;
