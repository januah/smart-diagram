-- 001_init.sql — core persistence (PRD §7.1): projects, diagrams, diagram_revisions.
--
-- IDs are application-generated UUIDs (node:crypto randomUUID) stored as text so
-- they match the API contract exactly and are stable/not name-derived (PRD §7).
-- All timestamps are timestamptz set by the application or DEFAULT now().

BEGIN;

CREATE TABLE IF NOT EXISTS projects (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

-- Dashboard lists only live projects by default.
CREATE INDEX IF NOT EXISTS projects_archived_at_idx ON projects (archived_at);
CREATE INDEX IF NOT EXISTS projects_updated_at_idx ON projects (updated_at DESC);

CREATE TABLE IF NOT EXISTS diagrams (
  id                  text PRIMARY KEY,
  project_id           text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name                text NOT NULL,
  type                text NOT NULL DEFAULT 'architecture',
  status              text NOT NULL DEFAULT 'draft',
  current_revision_id text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS diagrams_project_id_idx ON diagrams (project_id);
CREATE INDEX IF NOT EXISTS diagrams_updated_at_idx ON diagrams (updated_at DESC);

-- Append-only revision history; parent pointer forms the lineage chain.
-- revision_no is per-diagram, assigned by the repository under a transaction.
CREATE TABLE IF NOT EXISTS diagram_revisions (
  id                 text PRIMARY KEY,
  diagram_id          text NOT NULL REFERENCES diagrams (id) ON DELETE CASCADE,
  revision_no         integer NOT NULL,
  parent_revision_id  text REFERENCES diagram_revisions (id),
  document_json       jsonb NOT NULL,
  change_summary      text,
  source              text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (diagram_id, revision_no),
  -- Guard: a document must carry its schemaVersion (PRD §7).
  CONSTRAINT diagram_revisions_document_has_schema_version
    CHECK (jsonb_typeof(document_json -> 'schemaVersion') = 'number')
);

CREATE INDEX IF NOT EXISTS diagram_revisions_diagram_id_idx
  ON diagram_revisions (diagram_id, revision_no DESC);
CREATE INDEX IF NOT EXISTS diagram_revisions_parent_idx
  ON diagram_revisions (parent_revision_id);

COMMIT;