/**
 * AI Detector & Humanizer documents: a writer's pasted draft, its style/quality analysis, the
 * humanised rewrite and the before/after approval state. CREATE/ADD IF NOT EXISTS only: this SQL
 * runs on every server start against existing data.
 */
export const aiStudioSchema = `
CREATE TABLE IF NOT EXISTS ai_docs (
  id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  original text NOT NULL DEFAULT '', original_hash text NOT NULL DEFAULT '',
  humanized text, instructions text NOT NULL DEFAULT '',
  detector jsonb, checks jsonb NOT NULL DEFAULT '[]', changes jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'draft', approved_by text, approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_docs_owner ON ai_docs(owner_id, updated_at DESC);
ALTER TABLE ai_docs ADD COLUMN IF NOT EXISTS originality jsonb;
ALTER TABLE ai_docs ADD COLUMN IF NOT EXISTS fact_guard jsonb;
ALTER TABLE ai_docs ADD COLUMN IF NOT EXISTS articulation jsonb;
ALTER TABLE ai_docs ADD COLUMN IF NOT EXISTS findings jsonb NOT NULL DEFAULT '[]';
ALTER TABLE ai_docs ADD COLUMN IF NOT EXISTS humanize_status text;
`;
