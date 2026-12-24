import type { DrawData } from '../../src/types';
import type { OfficialAnswer, RunEvent, RunHistoryState, RunReview, RunSnapshot } from '../../src/types/practiceRunHistory';
import { conflict, integer, invalid, missing, object, page, paged, text, timeCursor, timeKey } from './externalLearning';
import { digest } from './practice';

type HistoryRow = RunHistoryState & { officialJson: string | null };
const maxTime = 86_400_000;
const eventKinds = ['enter', 'leave', 'firstStroke', 'answer', 'background', 'foreground'];
const snapshotReasons = ['time', 'leave', 'clear', 'erase', 'submit', 'timeout'];
export const historyId = (value: unknown) => {
  if (typeof value !== 'string' || !/^[\w-]{1,80}$/.test(value)) invalid('歷程 ID 格式不正確');
  return value;
};
const date = (value: unknown) => {
  const ms = Date.parse(text(value, 40, '時間'));
  if (!Number.isFinite(ms)) invalid('時間格式不正確');
  return new Date(ms).toISOString();
};
function checksum(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) invalid('草稿摘要格式不正確');
  return value;
}
function readProgress(raw: unknown): OfficialAnswer {
  const v = object(raw);
  let answer: OfficialAnswer['answer'] = null;
  if (v.answer != null) {
    const a = object(v.answer);
    if (a.kind === 'text') {
      if (typeof a.text !== 'string' || a.text.length > 16000) invalid('答案文字過長');
      answer = a.text.trim() ? {kind: 'text', text: a.text} : null;
    } else if (a.kind === 'choice' && Array.isArray(a.optionIds) && a.optionIds.length <= 30 &&
      a.optionIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 64)) {
      const optionIds = [...new Set(a.optionIds as string[])].sort();
      answer = optionIds.length ? {kind:'choice', optionIds} : null;
    } else invalid('答案格式不正確');
  }
  return { answer, durationMs: integer(v.durationMs, 0, maxTime, 'durationMs'),
    revisits: integer(v.revisits, 0, 10000, 'revisits'), answerChanges: integer(v.answerChanges, 0, 10000, 'answerChanges'),
    usedOriginalImage: v.usedOriginalImage === true, answeredAt: v.answeredAt == null ? null : date(v.answeredAt) };
}

export async function getRunHistory(db: D1Database, uid: string, setId: string, runId: string) {
  return db.prepare(`SELECT h.deadline_at deadlineAt,h.locked_at lockedAt,h.revealed_at revealedAt,h.official_json officialJson
    FROM practice_run_history h JOIN practice_set_runs r ON r.id=h.run_id
    WHERE r.id=? AND r.set_id=? AND r.user_id=?`).bind(runId, setId, uid).first<HistoryRow>();
}
export function publicHistory(row: HistoryRow): RunHistoryState {
  return {deadlineAt: row.deadlineAt, lockedAt: row.lockedAt, revealedAt: row.revealedAt};
}
async function requireHistory(db: D1Database, uid: string, setId: string, runId: string, entryId?: string) {
  const row = await getRunHistory(db, uid, setId, runId);
  if (!row) missing('找不到作答歷程');
  if (entryId && !await db.prepare('SELECT 1 FROM practice_set_questions WHERE id=? AND set_id=?').bind(entryId, setId).first()) missing('找不到此題');
  return row;
}

export async function appendRunEvents(db: D1Database, uid: string, setId: string, runId: string, raw: unknown) {
  await requireHistory(db, uid, setId, runId);
  const {events} = object(raw);
  if (!Array.isArray(events) || !events.length || events.length > 25) invalid('每批需包含 1 至 25 個事件');
  const now = new Date().toISOString();
  const normalized = events.map(rawEvent => {
    const v = object(rawEvent), kind = text(v.kind, 20, 'kind');
    if (!eventKinds.includes(kind)) invalid('未知作答事件');
    return {eventId: historyId(v.eventId), entryId: historyId(v.entryId), deviceSession: historyId(v.deviceSession),
      sequence: integer(v.sequence, 0, Number.MAX_SAFE_INTEGER, 'sequence'), occurredAt: date(v.occurredAt),
      kind: kind as RunEvent['kind'], progress: readProgress(v.progress)};
  });
  const writes = await db.batch(normalized.map(event => db.prepare(`INSERT INTO practice_run_events
    (run_id,entry_id,event_id,device_session,sequence,received_at,event_json)
    SELECT h.run_id,e.id,?,?,?,?,? FROM practice_run_history h JOIN practice_set_runs r ON r.id=h.run_id
    JOIN practice_set_questions e ON e.set_id=r.set_id AND e.id=?
    WHERE h.run_id=? AND r.user_id=? AND r.set_id=?
    ON CONFLICT DO NOTHING`).bind(event.eventId, event.deviceSession, event.sequence, now, JSON.stringify(event), event.entryId, runId, uid, setId)));
  if (writes.some(result => !result.meta.changes)) {
    const prior = (await db.prepare(`SELECT event_id, event_json FROM practice_run_events WHERE run_id=? AND event_id IN (SELECT value FROM json_each(?))`)
      .bind(runId, JSON.stringify(normalized.map(e => e.eventId))).all<{event_id:string;event_json:string}>()).results;
    const stored = new Map(prior.map(e => [e.event_id, e.event_json]));
    if (normalized.some(e => stored.get(e.eventId) !== JSON.stringify(e))) conflict('事件已變更或不屬於本輪');
  }
  return {accepted: normalized.map(e => e.eventId)};
}

export async function lockRunHistory(db: D1Database, uid: string, setId: string, runId: string, raw: unknown) {
  let row = await requireHistory(db, uid, setId, runId);
  const now = new Date().toISOString();
  if (!row.lockedAt) {
    const entries = object(object(raw).entries);
    const questions = (await db.prepare(`WITH pinned AS (
      SELECT e.id,COALESCE(r.content_json,t.content_json) content FROM practice_set_questions e
      LEFT JOIN learning_question_revisions r ON r.id=e.revision_id LEFT JOIN text_practice_questions t ON t.id=e.text_question_id WHERE e.set_id=?
    ) SELECT id,json_extract(content,'$.questionType') kind,json_extract(content,'$.correctAnswer.kind') keyKind,
      (SELECT json_group_array(json_extract(value,'$.id')) FROM json_each(content,'$.options')) optionIds FROM pinned`)
      .bind(setId).all<{id:string;kind:string;keyKind:string|null;optionIds:string}>()).results;
    const contents = new Map(questions.map(row=>[row.id,{kind:row.kind,keyKind:row.keyKind,optionIds:new Set(JSON.parse(row.optionIds) as string[])}]));
    if (Object.keys(entries).some(id => !contents.has(id))) invalid('凍結的題目不屬於本輪');
    const validAnswer=(id:string,answer:OfficialAnswer['answer'])=>{
      if(!answer)return true;
      const question=contents.get(id);
      if(!question)return false;
      if(answer.kind==='choice')return answer.optionIds.every(option=>question.optionIds.has(option))&&
        (question.kind!=='single_choice'||answer.optionIds.length===1);
      return !['single_choice','multiple_choice'].includes(question.kind)||question.keyKind!=='choice';
    };
    const official: Record<string, OfficialAnswer> = Object.create(null);
    if (row.deadlineAt && now >= row.deadlineAt) {
      const received = (await db.prepare(`SELECT entry_id,event_json FROM (
        SELECT entry_id,event_json,row_number() OVER (PARTITION BY entry_id ORDER BY received_at DESC,rowid DESC) position
        FROM practice_run_events WHERE run_id=? AND received_at<?) WHERE position=1`)
        .bind(runId, row.deadlineAt).all<{entry_id:string;event_json:string}>()).results;
      for (const event of received) {
        const progress=(JSON.parse(event.event_json) as RunEvent).progress;
        if(validAnswer(event.entry_id,progress.answer))official[event.entry_id]=progress;
      }
    } else {
      for (const [id, input] of Object.entries(entries)) {
        const v = object(input), progress = readProgress(v);
        if(!validAnswer(id,progress.answer))invalid('答案包含此題沒有的選項');
        official[id] = v.finalSnapshotId === undefined ? progress : {...progress, finalSnapshotId: historyId(v.finalSnapshotId),
          finalInkDigest: v.finalInkDigest === null ? null : checksum(v.finalInkDigest)};
      }
    }
    await db.prepare(`UPDATE practice_run_history SET locked_at=?,official_json=? WHERE run_id=? AND locked_at IS NULL`)
      .bind(row.deadlineAt && now >= row.deadlineAt ? row.deadlineAt : now, JSON.stringify(official), runId).run();
    row = await requireHistory(db, uid, setId, runId);
  }
  return {...publicHistory(row), entries: JSON.parse(row.officialJson || '{}') as Record<string, OfficialAnswer>};
}

export async function revealRunHistory(db: D1Database, uid: string, setId: string, runId: string) {
  const row = await requireHistory(db, uid, setId, runId);
  if (!row.lockedAt) conflict('需要先鎖定正式答案');
  await db.prepare('UPDATE practice_run_history SET revealed_at=? WHERE run_id=? AND revealed_at IS NULL')
    .bind(new Date().toISOString(), runId).run();
}

function inkData(value: unknown): DrawData {
  const ink = object(value);
  const point = (value: unknown, size: number) => Array.isArray(value) && value.length === size &&
    value.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1_000_000);
  if (!Array.isArray(ink.strokes) || !Array.isArray(ink.eraserMasks) ||
    !ink.strokes.every(raw => {
      const stroke = object(raw);
      return typeof stroke.color === 'string' && stroke.color.length <= 64 && typeof stroke.width === 'number' &&
        stroke.width > 0 && stroke.width <= 100 && Array.isArray(stroke.points) && stroke.points.every(p => point(p, 3));
    }) || !ink.eraserMasks.every(raw => {
      const mask = object(raw);
      return Number.isSafeInteger(mask.strokeIdx) && Array.isArray(mask.segmentRange) && mask.segmentRange.every(p => point(p, 2));
    })) invalid('筆跡格式不正確');
  for (const dimension of ['baseWidth', 'baseHeight', 'calcSpaceHeight'] as const) {
    const size = ink[dimension];
    if (size !== undefined && (typeof size !== 'number' || !Number.isFinite(size) || size < 0 || size > 50_000)) invalid('畫布尺寸不正確');
  }
  return value as DrawData;
}

export async function saveRunSnapshot(db: D1Database, uid: string, setId: string, runId: string, entryId: string, snapshotId: string, raw: unknown) {
  const row = await requireHistory(db, uid, setId, runId, entryId);
  historyId(snapshotId);
  const v = object(raw), activeMs = integer(v.activeMs, 0, maxTime, 'activeMs'), capturedAt = date(v.capturedAt), reason = text(v.reason, 12, 'reason');
  if (!snapshotReasons.includes(reason)) invalid('未知留存原因');
  const ink = v.ink == null ? null : inkData(v.ink), inkJson = ink ? JSON.stringify(ink) : null, key = ink ? await digest(ink) : v.digest == null ? null : checksum(v.digest);
  const now = new Date().toISOString();
  const official = row.officialJson ? JSON.parse(row.officialJson)[entryId] as OfficialAnswer | undefined : undefined;
  const committed = official?.finalSnapshotId === snapshotId && official?.finalInkDigest === key && official.durationMs === activeMs && reason === 'submit';
  const writes = inkJson ? [db.prepare('INSERT OR IGNORE INTO practice_run_ink(run_id,entry_id,digest,ink_json) VALUES(?,?,?,?)').bind(runId, entryId, key, inkJson)] : [];
  writes.push(db.prepare(`INSERT OR IGNORE INTO practice_run_snapshots
    (run_id,entry_id,snapshot_id,digest,active_ms,captured_at,received_at,reason,verified)
    SELECT run_id,?,?,?,?,?,?,?,CASE WHEN ? OR (locked_at IS NULL AND (deadline_at IS NULL OR ?<deadline_at)) THEN 1 ELSE 0 END
    FROM practice_run_history WHERE run_id=?
    AND (? IS NULL OR EXISTS (SELECT 1 FROM practice_run_ink WHERE run_id=? AND entry_id=? AND digest=?))`)
    .bind(entryId, snapshotId, key, activeMs, capturedAt, now, reason, committed ? 1 : 0, now, runId, key, runId, entryId, key));
  await db.batch(writes);
  const snapshot = await db.prepare(`SELECT snapshot_id snapshotId,digest,active_ms activeMs,captured_at capturedAt,reason,verified
    FROM practice_run_snapshots WHERE run_id=? AND entry_id=? AND snapshot_id=?`).bind(runId, entryId, snapshotId).first<RunSnapshot>();
  if (!snapshot) missing('需要先上傳筆跡');
  if (snapshot.digest !== key || snapshot.activeMs !== activeMs || snapshot.capturedAt !== capturedAt || snapshot.reason !== reason) conflict('草稿快照 ID 已使用');
  return {snapshotId, digest: key};
}

export async function listRunHistory(db: D1Database, uid: string, setId: string, runId: string) {
  const history = await requireHistory(db, uid, setId, runId);
  const items = (await db.prepare(`SELECT e.id entryId, COUNT(s.snapshot_id) snapshots,
    EXISTS(SELECT 1 FROM practice_run_reviews WHERE run_id=? AND review_key=e.id AND reflection IS NOT NULL) hasReview
    FROM practice_set_questions e LEFT JOIN practice_run_snapshots s ON s.run_id=? AND s.entry_id=e.id
    WHERE e.set_id=? GROUP BY e.id ORDER BY e.position`).bind(runId, runId, setId).all()).results;
  return {...publicHistory(history), items};
}

export async function runSnapshots(db: D1Database, uid: string, setId: string, runId: string, entryId: string, query: Record<string,string>) {
  await requireHistory(db, uid, setId, runId, entryId);
  const {limit,cursor} = page(query, 100), bound = query.atOrBeforeMs === undefined ? maxTime : integer(Number(query.atOrBeforeMs), 0, maxTime, 'atOrBeforeMs');
  const [ms,id] = timeCursor(cursor);
  const rows = (await db.prepare(`SELECT snapshot_id snapshotId,digest,active_ms activeMs,captured_at capturedAt,reason,verified
    FROM practice_run_snapshots WHERE run_id=? AND entry_id=? AND active_ms<=? AND (active_ms,snapshot_id)<(?,?)
    ORDER BY active_ms DESC,snapshot_id DESC LIMIT ?`).bind(runId,entryId,bound,cursor ? integer(Number(ms),0,maxTime,'cursor') : maxTime + 1,id,limit+1).all<RunSnapshot>()).results;
  return paged(rows,limit,r=>timeKey(String(r.activeMs),r.snapshotId));
}
export async function readRunInk(db: D1Database, uid: string, setId: string, runId: string, entryId: string, assetId: string) {
  await requireHistory(db, uid, setId, runId, entryId);
  const row = await db.prepare('SELECT ink_json FROM practice_run_ink WHERE run_id=? AND entry_id=? AND digest=?')
    .bind(runId,entryId,checksum(assetId)).first<{ink_json:string}>();
  if (!row) missing('找不到草稿');
  return row.ink_json;
}
export async function readRunEvents(db: D1Database, uid: string, setId: string, runId: string, entryId: string | undefined, query: Record<string,string>) {
  const history=await requireHistory(db, uid, setId, runId, entryId);
  const {limit,cursor} = page(query,100), [at,sequence] = cursor ? timeCursor(cursor) : ['', '0'];
  const position=integer(Number(sequence),0,Number.MAX_SAFE_INTEGER,'cursor');
  const rows = (await db.prepare(`SELECT event_json,received_at,rowid position FROM practice_run_events
    WHERE run_id=? AND (received_at,rowid)>(?,?) ${entryId?'AND entry_id=?':''} ORDER BY received_at,rowid LIMIT ?`)
    .bind(runId,at,position,...(entryId?[entryId]:[]),limit+1).all<{event_json:string;received_at:string;position:number}>()).results;
  const result = paged(rows,limit,r=>timeKey(r.received_at,String(r.position)));
  return {...result, items:result.items.map(r=>({...JSON.parse(r.event_json) as RunEvent, receivedAt:r.received_at,
    verified:!(history.lockedAt&&r.received_at>=history.lockedAt||history.deadlineAt&&r.received_at>=history.deadlineAt)}))};
}

export async function runReview(db: D1Database, uid: string, setId: string, runId: string, entryId: string | undefined, write?: {version: number; reflection: string | null}) {
  const history = await requireHistory(db,uid,setId,runId,entryId);
  if (!history.revealedAt) conflict('交卷後可儲存個人檢討');
  const key = entryId || '';
  if (write) {
    const version = integer(write.version,0,Number.MAX_SAFE_INTEGER,'version');
    const reflection = write.reflection === null ? null : text(write.reflection,16_000,'reflection');
    const now = new Date().toISOString();
    const result = version === 0
      ? await db.prepare('INSERT OR IGNORE INTO practice_run_reviews(run_id,review_key,entry_id,reflection,version,updated_at) VALUES(?,?,?,?,1,?)')
        .bind(runId,key,entryId??null,reflection,now).run()
      : await db.prepare('UPDATE practice_run_reviews SET reflection=?,version=version+1,updated_at=? WHERE run_id=? AND review_key=? AND version=?')
        .bind(reflection,now,runId,key,version).run();
    if (!result.meta.changes) return null;
  }
  return await db.prepare('SELECT reflection,version,updated_at updatedAt FROM practice_run_reviews WHERE run_id=? AND review_key=?').bind(runId,key)
    .first<RunReview>() ?? {reflection:null,version:0};
}
