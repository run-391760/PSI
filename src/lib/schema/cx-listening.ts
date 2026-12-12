/** Tables owned by the CX listening module. CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS only. */
export const cxListeningSchema = `
CREATE TABLE IF NOT EXISTS cx_listening_settings (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  volume_z real NOT NULL DEFAULT 3,
  negative_z real NOT NULL DEFAULT 3,
  min_mentions integer NOT NULL DEFAULT 5,
  baseline_days integer NOT NULL DEFAULT 14,
  window_hours integer NOT NULL DEFAULT 24,
  escalation_owner text NOT NULL DEFAULT '',
  notify boolean NOT NULL DEFAULT true,
  first_fetch_at timestamptz,
  last_fetch_at timestamptz,
  last_fetch jsonb NOT NULL DEFAULT '{}',
  last_detect_at timestamptz,
  last_detect jsonb NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS cx_listening_topic_opts (
  topic_id text PRIMARY KEY REFERENCES cx_topics(id) ON DELETE CASCADE,
  app_ids jsonb NOT NULL DEFAULT '[]'
);
-- WP-K3 topic editor: AND CONTAINS, exclusions, regional, more settings, objective, creator, fetch tracking.
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS and_contains jsonb NOT NULL DEFAULT '[]';
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS exclude_authors jsonb NOT NULL DEFAULT '[]';
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS exclude_sites jsonb NOT NULL DEFAULT '[]';
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS countries jsonb NOT NULL DEFAULT '[]';
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS min_followers integer NOT NULL DEFAULT 0;
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS verified_only boolean NOT NULL DEFAULT false;
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS fetch_frequency text NOT NULL DEFAULT 'hourly';
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS objective text NOT NULL DEFAULT '';
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS created_by text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE cx_listening_topic_opts ADD COLUMN IF NOT EXISTS last_fetched_at timestamptz;
CREATE INDEX IF NOT EXISTS cx_mentions_topic ON cx_mentions(project_id, topic_id, published_at DESC);

CREATE TABLE IF NOT EXISTS cx_crisis_events (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  topic_id text REFERENCES cx_topics(id) ON DELETE SET NULL,
  scope_key text NOT NULL,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('volume','negative','both')),
  severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning','critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','monitoring','resolved')),
  owner text NOT NULL DEFAULT '',
  metrics jsonb NOT NULL DEFAULT '{}',
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  peak_z real NOT NULL DEFAULT 0,
  detected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS cx_crisis_events_project ON cx_crisis_events(project_id, status, detected_at DESC);

CREATE TABLE IF NOT EXISTS cx_crisis_mentions (
  event_id text NOT NULL REFERENCES cx_crisis_events(id) ON DELETE CASCADE,
  mention_id text NOT NULL REFERENCES cx_mentions(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, mention_id)
);

-- Tickets from connected social channels (Facebook, Instagram, LinkedIn, X comments and messages) in a spike.
CREATE TABLE IF NOT EXISTS cx_crisis_tickets (
  event_id text NOT NULL REFERENCES cx_crisis_events(id) ON DELETE CASCADE,
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, ticket_id)
);

CREATE TABLE IF NOT EXISTS cx_crisis_notes (
  id text PRIMARY KEY,
  event_id text NOT NULL REFERENCES cx_crisis_events(id) ON DELETE CASCADE,
  author_user_id text REFERENCES users(id) ON DELETE SET NULL,
  author_name text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'note' CHECK (kind IN ('note','status','system')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_crisis_notes_event ON cx_crisis_notes(event_id, created_at);

-- WP3: crisis v2, reviews, trending, UGC, command centre, social analytics
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS auto_ticket boolean NOT NULL DEFAULT false;
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS playbooks_seeded boolean NOT NULL DEFAULT false;
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS auto_ticket_all boolean NOT NULL DEFAULT false;
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS rating_drop real NOT NULL DEFAULT 0.5;
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS rating_alert_at timestamptz;
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS trending_alerts boolean NOT NULL DEFAULT true;
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS trending_sent jsonb NOT NULL DEFAULT '{}';
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS er_formula jsonb NOT NULL DEFAULT '{}';
-- Create an inbox ticket for EVERY new listening mention (not only crisis-spike ones), so hashtag/tag
-- posts land in All Messages even when non-actionable.
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS auto_ticket_every boolean NOT NULL DEFAULT false;
-- Set once the brand's whole Reddit history has been pulled, so the expensive deep sweep (every sort
-- order, all time) runs a single time and routine fetches stay cheap.
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS reddit_backfilled_at timestamptz;
-- Reddit fetch state kept apart from the run-wide last_fetch_at, which advances even when a source
-- failed. The incremental window is computed from reddit_fetched_at, so a failed or partial Reddit
-- fetch leaves the watermark where it was and the next run asks for the gap again instead of
-- silently skipping over mentions nobody ever collected.
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS reddit_fetched_at timestamptz;
-- How many jobs of the one-off deep sweep have completed. The sweep costs real money per result and
-- is far too long for one run, so it resumes here rather than restarting (and re-paying) each time.
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS reddit_cursor integer NOT NULL DEFAULT 0;
-- Monid run ids that were started and billed but had not finished when the run gave up waiting.
-- They are collected for free at the start of the next fetch: [{ id, at }].
ALTER TABLE cx_listening_settings ADD COLUMN IF NOT EXISTS reddit_pending jsonb NOT NULL DEFAULT '[]';
ALTER TABLE cx_crisis_events ADD COLUMN IF NOT EXISTS risk jsonb NOT NULL DEFAULT '{}';

-- Instagram Hashtag Search: resolved hashtag->id cache (Graph requires querying media by hashtag id,
-- and the 30-unique-hashtags/7-day quota is per IG business account).
CREATE TABLE IF NOT EXISTS cx_ig_hashtags (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tag text NOT NULL, hashtag_id text NOT NULL, resolved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, tag)
);

CREATE TABLE IF NOT EXISTS cx_listening_media (
  mention_id text PRIMARY KEY REFERENCES cx_mentions(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  media jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_listening_media_project ON cx_listening_media(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cx_ugc_consent (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  mention_id text NOT NULL REFERENCES cx_mentions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','granted','denied','withdrawn')),
  request_text text NOT NULL DEFAULT '',
  rights_note text NOT NULL DEFAULT '',
  history jsonb NOT NULL DEFAULT '[]',
  requested_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(project_id, mention_id)
);

CREATE TABLE IF NOT EXISTS cx_crisis_playbooks (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  auto_attach text NOT NULL DEFAULT 'none' CHECK (auto_attach IN ('none','any','critical')),
  steps jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cx_crisis_checklists (
  event_id text NOT NULL REFERENCES cx_crisis_events(id) ON DELETE CASCADE,
  playbook_id text NOT NULL REFERENCES cx_crisis_playbooks(id) ON DELETE CASCADE,
  items jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, playbook_id)
);

CREATE TABLE IF NOT EXISTS cx_command_boards (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  streams jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
`;
