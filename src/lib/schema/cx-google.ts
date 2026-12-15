/**
 * Brand-level Google connections ("Connect with Google" in Omni-Channel Setup), one per purpose:
 * - youtube: the brand channel's owner (youtube.force-ssl) to like, reply and upload as the channel;
 * - gbp: a manager of the brand's Business Profile locations (business.manage) to read and answer reviews.
 * The refresh token is kept (encrypted), so access renews itself instead of expiring after an hour.
 */
export const cxGoogleSchema = `
CREATE TABLE IF NOT EXISTS cx_google_links (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  purpose text NOT NULL,
  email text NOT NULL DEFAULT '',
  scopes text NOT NULL DEFAULT '',
  refresh_token_enc text NOT NULL,
  access_token_enc text,
  access_expires_at timestamptz,
  account_id text NOT NULL DEFAULT '',
  account_name text NOT NULL DEFAULT '',
  avatar text NOT NULL DEFAULT '',
  last_error text,
  connected_by text,
  connected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, purpose)
);
`;
