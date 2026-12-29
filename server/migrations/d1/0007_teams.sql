-- Several teams on one server (teams.mjs). Safe to run again.
CREATE TABLE IF NOT EXISTS server_teams (
  slug        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  closed      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE IF NOT EXISTS server_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL
);
