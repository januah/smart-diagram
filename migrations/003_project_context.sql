-- 003_project_context.sql — editable per-project AI context/constraints brief.
BEGIN;

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS context_notes text NOT NULL DEFAULT '';

COMMIT;
