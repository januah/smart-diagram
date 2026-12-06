-- 002_attachment_references.sql — attachment reference policy (PRD §8:
-- "Remove attachment subject to reference policy").
--
-- Diagram revisions record which attachments they were generated from via
-- document_json.attachmentIds. This index-backed table mirrors that fact so
-- DELETE /attachments/:id can 409 instead of silently orphaning a revision's
-- provenance. Rows are insert-only from the application; deletion cascades with
-- the revision (diagram_revisions.id ON DELETE CASCADE).
--
-- The attachments table normally has no numbered migration (the storage layer
-- creates it idempotently); this migration must be self-sufficient, so it
-- creates the table too when it is missing.

BEGIN;

CREATE TABLE IF NOT EXISTS attachments (
  id                 text PRIMARY KEY,
  project_id         text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  filename           text NOT NULL,
  mime_type          text NOT NULL,
  byte_size          bigint NOT NULL,
  sha256             text,
  storage_key        text NOT NULL,
  extraction_status  text NOT NULL DEFAULT 'pending',
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attachment_references (
  attachment_id text NOT NULL REFERENCES attachments (id) ON DELETE CASCADE,
  diagram_id    text NOT NULL REFERENCES diagrams (id) ON DELETE CASCADE,
  revision_id   text NOT NULL REFERENCES diagram_revisions (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attachment_id, revision_id)
);

CREATE INDEX IF NOT EXISTS attachments_project_id_idx
  ON attachments (project_id);
CREATE INDEX IF NOT EXISTS attachment_references_attachment_idx
  ON attachment_references (attachment_id);
CREATE INDEX IF NOT EXISTS attachment_references_diagram_idx
  ON attachment_references (diagram_id);

COMMIT;