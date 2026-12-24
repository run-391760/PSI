/**
 * Account access and agent presence:
 * - auth_otps: one-time email codes for "forgot password" and for changing a password without the current one
 *   (hashed; 10 minutes; 5 attempts);
 * - cx_admin_agents.presence: 'auto' (Available while the agent is active in the app, Offline when they leave)
 *   or 'manual' (the status they picked stays); last_seen_at is the browser's last heartbeat;
 * - cx_contacts.avatar_at: when the contact's profile photo was last looked up;
 * - sessions.last_active_at: the session's last real activity, for the idle sign-out.
 */
import { ADDED_FEATURES } from "../cx/admin/pure/permissions";

export const cxAccessSchema = `
CREATE TABLE IF NOT EXISTS auth_otps (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_otps_user ON auth_otps(user_id, purpose, created_at DESC);
ALTER TABLE cx_admin_agents ADD COLUMN IF NOT EXISTS presence text NOT NULL DEFAULT 'auto';
ALTER TABLE cx_admin_agents ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
ALTER TABLE cx_contacts ADD COLUMN IF NOT EXISTS avatar_at timestamptz;
-- Last real activity (clicks, typing, scrolling) of a session: idle sessions are refused (SESSION_IDLE_MINUTES).
-- Tabs a member may open (null = every tab), chosen when the user is added or their role changes.
ALTER TABLE cx_members ADD COLUMN IF NOT EXISTS tabs jsonb;
-- Left-menu pages a member may open (null = every page of their tabs).
ALTER TABLE cx_members ADD COLUMN IF NOT EXISTS items jsonb;
ALTER TABLE cx_settings_invites ADD COLUMN IF NOT EXISTS items jsonb;
ALTER TABLE cx_settings_invites ADD COLUMN IF NOT EXISTS tabs jsonb;
ALTER TABLE cx_settings_invites ADD COLUMN IF NOT EXISTS seo boolean NOT NULL DEFAULT false;
-- Every topic that found a mention (a post can match several topics; cx_mentions.topic_id keeps only the first).
CREATE TABLE IF NOT EXISTS cx_mention_topics (
  mention_id text NOT NULL REFERENCES cx_mentions(id) ON DELETE CASCADE,
  topic_id text NOT NULL REFERENCES cx_topics(id) ON DELETE CASCADE,
  project_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mention_id, topic_id)
);
CREATE INDEX IF NOT EXISTS cx_mention_topics_topic ON cx_mention_topics(topic_id);
INSERT INTO cx_mention_topics(mention_id, topic_id, project_id)
  SELECT m.id, m.topic_id, m.project_id FROM cx_mentions m JOIN cx_topics t ON t.id=m.topic_id
   WHERE NOT EXISTS (SELECT 1 FROM cx_mention_topics LIMIT 1)
  ON CONFLICT DO NOTHING;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_active_at timestamptz NOT NULL DEFAULT now();
-- A member's own features (Settings → Users → Change role & access); null = their role's features.
ALTER TABLE cx_members ADD COLUMN IF NOT EXISTS actions jsonb;
ALTER TABLE cx_settings_invites ADD COLUMN IF NOT EXISTS actions jsonb;
-- Custom roles made before per-feature access get its features once (version 1); roles made later start at 1.
ALTER TABLE cx_admin_roles ADD COLUMN IF NOT EXISTS features_version integer NOT NULL DEFAULT 0;
UPDATE cx_admin_roles SET features_version=1,
  actions=(SELECT COALESCE(jsonb_agg(DISTINCT x), '[]'::jsonb) FROM jsonb_array_elements_text(actions || '${JSON.stringify(ADDED_FEATURES)}'::jsonb) x)
 WHERE features_version < 1;
ALTER TABLE cx_admin_roles ALTER COLUMN features_version SET DEFAULT 1;
-- Data deletion requests from Meta's callback (/api/meta/data-deletion), looked up by code on /data-deletion.
CREATE TABLE IF NOT EXISTS data_deletion_requests (
  code text PRIMARY KEY,
  source text NOT NULL DEFAULT 'meta',
  external_user_id text NOT NULL,
  status text NOT NULL DEFAULT 'received',
  detail text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
`;
