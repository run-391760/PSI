/**
 * The brand's X (Twitter) account connection ("Connect with X" in Omni-Channel Setup).
 *
 * X user access tokens live about two hours, so a token pasted by hand stops working the same morning it
 * was pasted. Authorizing once with OAuth 2.0 + PKCE and keeping the refresh token (encrypted) lets access
 * renew itself, the way the Google connection already does.
 *
 * One row per brand: X's own API acts as exactly one account per authorization.
 */
export const cxXSchema = `
CREATE TABLE IF NOT EXISTS cx_x_links (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  account_id text NOT NULL DEFAULT '',
  username text NOT NULL DEFAULT '',
  account_name text NOT NULL DEFAULT '',
  avatar text NOT NULL DEFAULT '',
  scopes text NOT NULL DEFAULT '',
  refresh_token_enc text NOT NULL,
  access_token_enc text,
  access_expires_at timestamptz,
  last_error text,
  connected_by text,
  connected_at timestamptz NOT NULL DEFAULT now(),
  refreshed_at timestamptz
);
`;
