/** Tables owned by the CX inbox module. CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS only. */
export const cxInboxSchema = `
CREATE TABLE IF NOT EXISTS cx_inbox_rules (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'route' CHECK (kind IN ('route','tag')),
  name text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  match text NOT NULL DEFAULT 'all' CHECK (match IN ('all','any')),
  conditions jsonb NOT NULL DEFAULT '[]',
  actions jsonb NOT NULL DEFAULT '{}',
  hits integer NOT NULL DEFAULT 0,
  last_hit_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_rules_project ON cx_inbox_rules(project_id, kind, position);

CREATE TABLE IF NOT EXISTS cx_inbox_canned (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title text NOT NULL,
  shortcut text NOT NULL DEFAULT '',
  body text NOT NULL,
  uses integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_canned_project ON cx_inbox_canned(project_id, title);

CREATE TABLE IF NOT EXISTS cx_inbox_chat_sessions (
  id text PRIMARY KEY,
  channel_id text NOT NULL REFERENCES cx_channels(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  ticket_id text REFERENCES cx_tickets(id) ON DELETE SET NULL,
  contact_id text REFERENCES cx_contacts(id) ON DELETE SET NULL,
  name text NOT NULL DEFAULT '',
  email text,
  page_url text,
  user_agent text,
  visitor_seen_at timestamptz NOT NULL DEFAULT now(),
  visitor_typing_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_chat_ticket ON cx_inbox_chat_sessions(ticket_id);

CREATE TABLE IF NOT EXISTS cx_inbox_presence (
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name text NOT NULL DEFAULT '',
  typing boolean NOT NULL DEFAULT false,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_id, user_id)
);

CREATE TABLE IF NOT EXISTS cx_inbox_sla_alerts (
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('first_response','resolution')),
  notified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ticket_id, kind)
);

-- Filters someone last used on the inbox pages, for one sign-in on one day (saved-filters.ts).
CREATE TABLE IF NOT EXISTS cx_inbox_saved_filters (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  page text NOT NULL CHECK (page IN ('all','queue')),
  session_key text NOT NULL,
  day date NOT NULL,
  query text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, project_id, page)
);

CREATE TABLE IF NOT EXISTS cx_inbox_events (
  id text PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  actor text NOT NULL DEFAULT '',
  kind text NOT NULL,
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_events_ticket ON cx_inbox_events(ticket_id, created_at);
-- Tickets closed by a clean-up (bulk close of old tickets), so statistics can count them apart from real resolutions.
CREATE INDEX IF NOT EXISTS cx_inbox_events_cleanup ON cx_inbox_events(ticket_id, created_at) WHERE detail LIKE 'Closed: clean-up of tickets%';

CREATE TABLE IF NOT EXISTS cx_contact_notes (
  id text PRIMARY KEY,
  contact_id text NOT NULL REFERENCES cx_contacts(id) ON DELETE CASCADE,
  author_user_id text REFERENCES users(id) ON DELETE SET NULL,
  author_name text NOT NULL DEFAULT '',
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_contact_notes_contact ON cx_contact_notes(contact_id, created_at DESC);

-- Agent workspace (WP1): CRM status overlay, severity, parent-child, escalation per ticket.
CREATE TABLE IF NOT EXISTS cx_inbox_ticket_meta (
  ticket_id text PRIMARY KEY REFERENCES cx_tickets(id) ON DELETE CASCADE,
  crm_status text,
  severity text,
  parent_id text REFERENCES cx_tickets(id) ON DELETE SET NULL,
  escalated_at timestamptz,
  escalated_to text,
  sentiment_manual boolean NOT NULL DEFAULT false,
  reopen_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_ticket_meta_parent ON cx_inbox_ticket_meta(parent_id) WHERE parent_id IS NOT NULL;
-- Ticket bucketing (src/lib/cx/inbox/bucket.ts): the conversation a ticket is, as "<network>:<author>|<page>", and
-- how it was grouped. The next item from the same person to the same page joins this ticket instead of opening a
-- second one, which is where 239 of 3,360 duplicate tickets came from.
ALTER TABLE cx_inbox_ticket_meta ADD COLUMN IF NOT EXISTS conversation_key text;
ALTER TABLE cx_inbox_ticket_meta ADD COLUMN IF NOT EXISTS bucket_reason text;
CREATE INDEX IF NOT EXISTS cx_inbox_ticket_meta_conversation ON cx_inbox_ticket_meta(conversation_key) WHERE conversation_key IS NOT NULL;

-- One row per public post or comment already in the inbox, keyed by its canonical URL (or the network's id when it
-- has no URL). The same item reaching us again by another route — a second listening topic, the page's own comment
-- feed — finds this row and is skipped instead of becoming a duplicate ticket.
CREATE TABLE IF NOT EXISTS cx_inbox_item_keys (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  message_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, item_key)
);
CREATE INDEX IF NOT EXISTS cx_inbox_item_keys_ticket ON cx_inbox_item_keys(ticket_id);

CREATE TABLE IF NOT EXISTS cx_inbox_reminders (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  created_by text REFERENCES users(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT '',
  remind_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '',
  user_ids jsonb NOT NULL DEFAULT '[]',
  fired_at timestamptz,
  dismissed jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_reminders_due ON cx_inbox_reminders(project_id, remind_at) WHERE fired_at IS NULL;
CREATE INDEX IF NOT EXISTS cx_inbox_reminders_ticket ON cx_inbox_reminders(ticket_id);

CREATE TABLE IF NOT EXISTS cx_inbox_files (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id text REFERENCES cx_tickets(id) ON DELETE SET NULL,
  filename text NOT NULL,
  mime text NOT NULL,
  size bigint NOT NULL DEFAULT 0,
  file text NOT NULL,
  public_token text NOT NULL UNIQUE,
  uploaded_by text REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_files_project ON cx_inbox_files(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cx_inbox_emails (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('escalate','forward','compose')),
  to_addrs jsonb NOT NULL DEFAULT '[]',
  cc_addrs jsonb NOT NULL DEFAULT '[]',
  bcc_addrs jsonb NOT NULL DEFAULT '[]',
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','failed')),
  error text,
  message_id text,
  sent_by text REFERENCES users(id) ON DELETE SET NULL,
  sent_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cx_inbox_emails_ticket ON cx_inbox_emails(ticket_id, created_at);

CREATE TABLE IF NOT EXISTS cx_inbox_message_meta (
  message_id text PRIMARY KEY REFERENCES cx_messages(id) ON DELETE CASCADE,
  reply_to text,
  mentions jsonb NOT NULL DEFAULT '[]',
  email_id text
);
ALTER TABLE cx_inbox_message_meta ADD COLUMN IF NOT EXISTS moderation text;
ALTER TABLE cx_inbox_message_meta ADD COLUMN IF NOT EXISTS edited_at timestamptz;
-- LinkedIn mention / hashtag spans of a message's text, so it shows the way LinkedIn does.
ALTER TABLE cx_inbox_message_meta ADD COLUMN IF NOT EXISTS rich jsonb;
-- The connected profile a reply was posted from, when it isn't the ticket's own.
ALTER TABLE cx_inbox_message_meta ADD COLUMN IF NOT EXISTS via_channel_id text;

-- People seen in LinkedIn content about the brand (tagged in posts, or authors of posts/comments), so authors
-- show a name and replies can tag them. Names come from the content itself; notes and tags are the team's own.
CREATE TABLE IF NOT EXISTS cx_linkedin_people (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  urn text NOT NULL,
  name text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  tags jsonb NOT NULL DEFAULT '[]',
  seen integer NOT NULL DEFAULT 0,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, urn)
);
ALTER TABLE cx_linkedin_people ADD COLUMN IF NOT EXISTS photo_url text NOT NULL DEFAULT '';
ALTER TABLE cx_linkedin_people ADD COLUMN IF NOT EXISTS profile_url text NOT NULL DEFAULT '';
ALTER TABLE cx_linkedin_people ADD COLUMN IF NOT EXISTS department text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS cx_inbox_translations (
  message_id text NOT NULL REFERENCES cx_messages(id) ON DELETE CASCADE,
  lang text NOT NULL,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, lang)
);

CREATE TABLE IF NOT EXISTS cx_inbox_locks (
  ticket_id text PRIMARY KEY REFERENCES cx_tickets(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name text NOT NULL DEFAULT '',
  acquired_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cx_inbox_prefs (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  prefs jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cx_inbox_signatures (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '',
  image_file_id text,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS cx_inbox_settings (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Every id a network uses for one post (LinkedIn: share, ugcPost and activity URNs), per receiving account, so a
-- post fetched again under another of its ids joins the ticket it already has instead of opening a second one.
CREATE TABLE IF NOT EXISTS cx_inbox_post_aliases (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  alias text NOT NULL,
  ticket_id text NOT NULL REFERENCES cx_tickets(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, channel_id, alias)
);
`;
