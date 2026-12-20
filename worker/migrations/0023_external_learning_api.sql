-- Scoped external keys use the existing hashed key records; legacy shortcut keys are unaffected.
CREATE TABLE external_api_grants (
 key_hash TEXT PRIMARY KEY REFERENCES api_keys(key_hash) ON DELETE CASCADE,
 access TEXT NOT NULL CHECK(access IN ('read','write'))
);
CREATE INDEX idx_api_key_prefix ON api_keys(key_prefix);
CREATE INDEX idx_external_owned_page ON items(user_id,id);
CREATE INDEX idx_external_saved_page ON saved_refs(user_id,id);

-- Text-only exercises are separate from the personal image/question library.
CREATE TABLE text_practice_questions (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 subject_id TEXT NOT NULL,topic_id TEXT,origin TEXT NOT NULL CHECK(origin IN ('ai','external')),
 content_json TEXT NOT NULL CHECK(json_valid(content_json)),tags_json TEXT NOT NULL CHECK(json_valid(tags_json)),
 explanation TEXT NOT NULL DEFAULT '',source TEXT NOT NULL DEFAULT '',model TEXT,
 created_at TEXT NOT NULL,request_hash TEXT NOT NULL,created_by TEXT NOT NULL
);
CREATE INDEX idx_text_practice_owner ON text_practice_questions(user_id,subject_id,id);
CREATE TABLE text_practice_question_sources (
 text_question_id TEXT NOT NULL REFERENCES text_practice_questions(id) ON DELETE CASCADE,
 learning_question_id TEXT NOT NULL REFERENCES learning_questions(id) ON DELETE CASCADE,
 revision_id TEXT NOT NULL REFERENCES learning_question_revisions(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL,PRIMARY KEY(text_question_id,learning_question_id)
);
CREATE INDEX idx_text_practice_source ON text_practice_question_sources(learning_question_id);
CREATE TABLE practice_sets (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 subject_id TEXT NOT NULL,title TEXT NOT NULL,settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
 version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,request_hash TEXT NOT NULL,created_by TEXT NOT NULL
);
CREATE INDEX idx_practice_sets_owner ON practice_sets(user_id,created_at DESC,id DESC);
CREATE TABLE practice_set_questions (
 id TEXT PRIMARY KEY,set_id TEXT NOT NULL REFERENCES practice_sets(id) ON DELETE CASCADE,
 position INTEGER NOT NULL,learning_question_id TEXT REFERENCES learning_questions(id) ON DELETE CASCADE,
 revision_id TEXT REFERENCES learning_question_revisions(id) ON DELETE CASCADE,
 text_question_id TEXT REFERENCES text_practice_questions(id) ON DELETE CASCADE,
 weakness_ids_json TEXT NOT NULL CHECK(json_valid(weakness_ids_json)),
 CHECK((learning_question_id IS NOT NULL AND revision_id IS NOT NULL AND text_question_id IS NULL) OR
 (learning_question_id IS NULL AND revision_id IS NULL AND text_question_id IS NOT NULL)),
 UNIQUE(set_id,position)
);
CREATE INDEX idx_practice_set_text_question ON practice_set_questions(text_question_id,set_id);
CREATE TABLE practice_set_runs (
 id TEXT PRIMARY KEY,set_id TEXT NOT NULL REFERENCES practice_sets(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 started_at TEXT NOT NULL,completed_at TEXT,request_hash TEXT NOT NULL,created_by TEXT NOT NULL
);
CREATE INDEX idx_practice_set_runs ON practice_set_runs(user_id,set_id,started_at,id);
CREATE TABLE practice_set_responses (
 id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES practice_set_runs(id) ON DELETE CASCADE,
 entry_id TEXT NOT NULL REFERENCES practice_set_questions(id) ON DELETE CASCADE,
 answer_json TEXT NOT NULL CHECK(json_valid(answer_json)),result TEXT NOT NULL CHECK(result IN ('correct','incorrect','skipped')),
 grading_method TEXT CHECK(grading_method IN ('automatic','self')),duration_ms INTEGER NOT NULL CHECK(duration_ms>=0),
 revisits INTEGER NOT NULL CHECK(revisits>=0),answer_changes INTEGER NOT NULL CHECK(answer_changes>=0),
 answered_at TEXT NOT NULL,request_hash TEXT NOT NULL,submitted_by TEXT NOT NULL,original_attempt_id TEXT REFERENCES practice_attempts(id) ON DELETE CASCADE,
 UNIQUE(run_id,entry_id)
);
CREATE INDEX idx_practice_set_responses_run ON practice_set_responses(run_id,entry_id);
CREATE INDEX idx_practice_set_responses_entry ON practice_set_responses(entry_id,run_id);

-- External proposals cannot overwrite confirmed learning data or confer confirmation.
CREATE TABLE external_question_changes (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id TEXT REFERENCES items(id) ON DELETE CASCADE,saved_ref_id TEXT REFERENCES saved_refs(id) ON DELETE CASCADE,
 base_row_version INTEGER NOT NULL,source_version TEXT NOT NULL,
 revision_id TEXT REFERENCES learning_question_revisions(id) ON DELETE CASCADE,correction_id TEXT REFERENCES learning_corrections(id) ON DELETE CASCADE,
 key_prefix TEXT NOT NULL,created_at TEXT NOT NULL,request_hash TEXT NOT NULL,
 CHECK((item_id IS NOT NULL)+(saved_ref_id IS NOT NULL)=1),CHECK((revision_id IS NOT NULL)+(correction_id IS NOT NULL)=1)
);
CREATE INDEX idx_external_changes_owned ON external_question_changes(user_id,item_id,created_at);
CREATE INDEX idx_external_changes_saved ON external_question_changes(user_id,saved_ref_id,created_at);
CREATE INDEX idx_external_changes_revision ON external_question_changes(revision_id);
CREATE INDEX idx_external_changes_correction ON external_question_changes(correction_id);
CREATE TABLE external_metadata_changes (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id TEXT REFERENCES items(id) ON DELETE CASCADE,saved_ref_id TEXT REFERENCES saved_refs(id) ON DELETE CASCADE,
 operation TEXT NOT NULL CHECK(operation IN ('metadata','append_note')),version INTEGER NOT NULL,
 key_prefix TEXT NOT NULL,created_at TEXT NOT NULL,request_hash TEXT NOT NULL,
 CHECK((item_id IS NOT NULL)+(saved_ref_id IS NOT NULL)=1)
);
CREATE TABLE external_attempt_sources (
 attempt_id TEXT PRIMARY KEY REFERENCES practice_attempts(id) ON DELETE CASCADE,key_prefix TEXT NOT NULL
);
CREATE TABLE external_upload_operations (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 key_prefix TEXT NOT NULL,request_hash TEXT NOT NULL,created_at TEXT NOT NULL
);
CREATE TABLE external_batch_operations (
 id TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,key_prefix TEXT NOT NULL,
 request_hash TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(user_id,id)
);
CREATE TABLE external_report_metadata (
 report_id TEXT PRIMARY KEY REFERENCES analysis_reports(id) ON DELETE CASCADE,
 provider TEXT NOT NULL,model TEXT NOT NULL,key_prefix TEXT NOT NULL,
 metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json))
);
CREATE INDEX idx_external_reports_page ON analysis_reports(user_id,created_at DESC,id DESC);
