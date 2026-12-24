CREATE TABLE practice_run_extensions (
  run_id TEXT PRIMARY KEY REFERENCES practice_run_history(run_id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  locked_at TEXT,
  answers_json TEXT CHECK(answers_json IS NULL OR json_valid(answers_json)),
  self_results_json TEXT CHECK(self_results_json IS NULL OR json_valid(self_results_json))
);

CREATE TABLE practice_run_phase_snapshots (
  run_id TEXT NOT NULL REFERENCES practice_run_history(run_id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES practice_set_questions(id) ON DELETE CASCADE,
  phase TEXT NOT NULL CHECK(phase IN ('extension','review')),
  snapshot_id TEXT NOT NULL,
  digest TEXT,
  active_ms INTEGER NOT NULL,
  captured_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  verified INTEGER NOT NULL,
  PRIMARY KEY(run_id,entry_id,phase,snapshot_id),
  FOREIGN KEY(run_id,entry_id,digest) REFERENCES practice_run_ink(run_id,entry_id,digest)
);
CREATE INDEX idx_practice_run_phase_snapshots ON practice_run_phase_snapshots(run_id,entry_id,phase,active_ms DESC,snapshot_id DESC);
CREATE INDEX idx_practice_run_correction_snapshots ON practice_run_phase_snapshots(run_id,entry_id,captured_at DESC,snapshot_id DESC) WHERE phase='review';

CREATE TABLE practice_run_review_details (
  run_id TEXT NOT NULL,
  review_key TEXT NOT NULL,
  cause TEXT,
  PRIMARY KEY(run_id,review_key),
  FOREIGN KEY(run_id,review_key) REFERENCES practice_run_reviews(run_id,review_key) ON DELETE CASCADE
);
