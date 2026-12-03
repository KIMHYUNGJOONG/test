PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT;
CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  body TEXT NOT NULL CHECK (json_valid(body))
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS record_codes
ON records(type, json_extract(body, '$.code'))
WHERE json_extract(body, '$.code') IS NOT NULL;
CREATE TABLE IF NOT EXISTS attachments (
  hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
  data BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS audit (
  sequence INTEGER PRIMARY KEY,
  happened TEXT NOT NULL,
  action TEXT NOT NULL,
  record_id TEXT,
  before_body TEXT CHECK (before_body IS NULL OR json_valid(before_body)),
  after_body TEXT CHECK (after_body IS NULL OR json_valid(after_body))
) STRICT;
