CREATE TABLE IF NOT EXISTS agenda_records (
  business_id TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (business_id, collection_name, record_id)
);

CREATE INDEX IF NOT EXISTS agenda_records_collection_updated_idx
  ON agenda_records (business_id, collection_name, updated_at);

CREATE INDEX IF NOT EXISTS agenda_records_data_date_idx
  ON agenda_records ((data->>'date'))
  WHERE collection_name = 'appointments';

CREATE TABLE IF NOT EXISTS agenda_audit (
  id BIGSERIAL PRIMARY KEY,
  business_id TEXT NOT NULL,
  collection_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  actor_uid TEXT NOT NULL,
  actor_email TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS agenda_audit_business_time_idx
  ON agenda_audit (business_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS agenda_audit_business_id_idx
  ON agenda_audit (business_id, id);
