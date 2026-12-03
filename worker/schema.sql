-- Tu Agenda Lista / Soham — D1 prototype schema
-- Empty test database only. Never apply to production or import real customer data yet.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS agenda_documents (
  business_id TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  data_json TEXT NOT NULL CHECK (json_valid(data_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (business_id, collection_name, document_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_agenda_documents_updated
  ON agenda_documents (business_id, updated_at);

CREATE TABLE IF NOT EXISTS agenda_changes (
  change_id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_id TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('upsert','delete')),
  version INTEGER NOT NULL,
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_agenda_changes_cursor
  ON agenda_changes (business_id, change_id);

CREATE TABLE IF NOT EXISTS agenda_idempotency (
  business_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (business_id, idempotency_key)
) WITHOUT ROWID;

-- Allowed collection names and role permissions are enforced by the Worker API,
-- never by trusting collection names or role claims supplied by the browser.
