/**
 * Workspace user hierarchy for the SEO tools (owner/admin manage users and grant per-tab access).
 * CX keeps its own per-project RBAC; this is the global SEO-side model. CREATE/ADD IF NOT EXISTS only.
 */
export const seoAccessSchema = `
CREATE TABLE IF NOT EXISTS seo_members (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member',
  tabs jsonb NOT NULL DEFAULT '[]',
  added_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
`;
