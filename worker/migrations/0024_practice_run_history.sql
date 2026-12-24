CREATE TABLE external_api_delete_grants (
  key_hash TEXT PRIMARY KEY REFERENCES external_api_grants(key_hash) ON DELETE CASCADE
);

CREATE TABLE practice_run_history (
  run_id TEXT PRIMARY KEY REFERENCES practice_set_runs(id) ON DELETE CASCADE,
  deadline_at TEXT,
  locked_at TEXT,
  revealed_at TEXT,
  official_json TEXT CHECK(official_json IS NULL OR json_valid(official_json))
);

CREATE TABLE practice_run_events (
  run_id TEXT NOT NULL REFERENCES practice_run_history(run_id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES practice_set_questions(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  device_session TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  received_at TEXT NOT NULL,
  event_json TEXT NOT NULL CHECK(json_valid(event_json)),
  PRIMARY KEY(run_id,event_id),
  UNIQUE(run_id,device_session,sequence)
);
CREATE INDEX idx_practice_run_events_entry ON practice_run_events(run_id,entry_id,received_at,event_id);
CREATE INDEX idx_practice_run_events_time ON practice_run_events(run_id,received_at);

CREATE TABLE practice_run_ink (
  run_id TEXT NOT NULL REFERENCES practice_run_history(run_id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES practice_set_questions(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  ink_json TEXT NOT NULL CHECK(json_valid(ink_json)),
  PRIMARY KEY(run_id,entry_id,digest)
);

CREATE TABLE practice_run_snapshots (
  run_id TEXT NOT NULL REFERENCES practice_run_history(run_id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES practice_set_questions(id) ON DELETE CASCADE,
  snapshot_id TEXT NOT NULL,
  digest TEXT,
  active_ms INTEGER NOT NULL,
  captured_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  verified INTEGER NOT NULL,
  PRIMARY KEY(run_id,entry_id,snapshot_id),
  FOREIGN KEY(run_id,entry_id,digest) REFERENCES practice_run_ink(run_id,entry_id,digest)
);
CREATE INDEX idx_practice_run_snapshots_entry ON practice_run_snapshots(run_id,entry_id,active_ms DESC,snapshot_id DESC);

CREATE TABLE practice_run_reviews (
  run_id TEXT NOT NULL REFERENCES practice_run_history(run_id) ON DELETE CASCADE,
  review_key TEXT NOT NULL,
  entry_id TEXT REFERENCES practice_set_questions(id) ON DELETE CASCADE,
  reflection TEXT,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(run_id,review_key)
);
