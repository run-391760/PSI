/**
 * Social analytics (Instagram first): the brand's own accounts and tracked competitor accounts, a daily row per
 * account (followers, reach, views…), and every post / reel / story with its metrics. Filled every few hours by
 * "cx.social.collect" (lib/cx/social-analytics/collect.ts); stories are captured within their 24 hours.
 */
export const cxSocialSchema = `
CREATE TABLE IF NOT EXISTS cx_sa_accounts (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  network text NOT NULL,
  account_id text NOT NULL,
  own boolean NOT NULL DEFAULT true,
  username text NOT NULL DEFAULT '',
  name text NOT NULL DEFAULT '',
  avatar text NOT NULL DEFAULT '',
  channel_id text,
  profile_id text,
  last_collected_at timestamptz,
  last_error text,
  PRIMARY KEY (project_id, network, account_id)
);
-- When the account's full history (every post, the longest daily history) was last fetched.
ALTER TABLE cx_sa_accounts ADD COLUMN IF NOT EXISTS history_at timestamptz;
CREATE TABLE IF NOT EXISTS cx_sa_daily (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  network text NOT NULL,
  account_id text NOT NULL,
  day date NOT NULL,
  followers integer,
  following integer,
  media_count integer,
  reach integer,
  views integer,
  accounts_engaged integer,
  interactions integer,
  profile_views integer,
  followers_gained integer,
  PRIMARY KEY (project_id, network, account_id, day)
);
CREATE TABLE IF NOT EXISTS cx_sa_posts (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  network text NOT NULL,
  account_id text NOT NULL,
  post_id text NOT NULL,
  kind text NOT NULL DEFAULT 'image',
  caption text NOT NULL DEFAULT '',
  media_url text,
  thumb_url text,
  permalink text,
  published_at timestamptz,
  likes integer, comments integer, saves integer, shares integer, reach integer, views integer, interactions integer,
  replies integer, taps_forward integer, taps_back integer, exits integer, follows integer, profile_visits integer,
  tags jsonb NOT NULL DEFAULT '[]',
  metrics_at timestamptz,
  PRIMARY KEY (project_id, network, post_id)
);
-- LinkedIn (and other networks): impressions and clicks; page-view breakdown and anything network-specific in extra.
ALTER TABLE cx_sa_daily ADD COLUMN IF NOT EXISTS impressions integer;
ALTER TABLE cx_sa_daily ADD COLUMN IF NOT EXISTS clicks integer;
ALTER TABLE cx_sa_daily ADD COLUMN IF NOT EXISTS likes integer;
ALTER TABLE cx_sa_daily ADD COLUMN IF NOT EXISTS comments integer;
ALTER TABLE cx_sa_daily ADD COLUMN IF NOT EXISTS shares integer;
ALTER TABLE cx_sa_daily ADD COLUMN IF NOT EXISTS extra jsonb;
ALTER TABLE cx_sa_posts ADD COLUMN IF NOT EXISTS impressions integer;
ALTER TABLE cx_sa_posts ADD COLUMN IF NOT EXISTS clicks integer;
CREATE INDEX IF NOT EXISTS cx_sa_posts_account ON cx_sa_posts(project_id, network, account_id, published_at DESC);
`;
