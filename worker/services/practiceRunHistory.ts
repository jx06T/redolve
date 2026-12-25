import type { DrawData } from '../../src/types';
import type { ExtensionAnswer, OfficialAnswer, RevealedRunDetails, RunEvent, RunHistoryState, RunPhase, RunReview, RunSnapshot } from '../../src/types/practiceRunHistory';
import type { LearningContent } from '../../src/types/learning';
import { gradePractice } from '../../src/types/practice';
import { conflict, integer, invalid, missing, object, page, paged, text, timeCursor, timeKey } from './externalLearning';
import { digest } from './practice';

type HistoryRow = RunHistoryState & { officialJson: string | null; extensionJson: string | null };
const maxTime = 86_400_000;
const eventKinds = ['enter', 'leave', 'firstStroke', 'answer', 'background', 'foreground','confidence'];
const snapshotReasons = ['time', 'leave', 'clear', 'erase', 'submit', 'timeout', 'manual'];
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
  if (v.confidence != null && v.confidence!=='certain' && v.confidence!=='unsure' && v.confidence!=='guess') invalid('信心標記不正確');
  return { answer, durationMs: integer(v.durationMs, 0, maxTime, 'durationMs'),
    revisits: integer(v.revisits, 0, 10000, 'revisits'), answerChanges: integer(v.answerChanges, 0, 10000, 'answerChanges'),
    usedOriginalImage: v.usedOriginalImage === true, answeredAt: v.answeredAt == null ? null : date(v.answeredAt),
    ...(v.confidence ? {confidence:v.confidence} : {}) };
}

export async function getRunHistory(db: D1Database, uid: string, setId: string, runId: string) {
  return db.prepare(`SELECT h.deadline_at deadlineAt,h.locked_at lockedAt,h.revealed_at revealedAt,h.official_json officialJson,
    x.started_at extensionStartedAt,x.locked_at extensionLockedAt,x.answers_json extensionJson
    FROM practice_run_history h JOIN practice_set_runs r ON r.id=h.run_id
    LEFT JOIN practice_run_extensions x ON x.run_id=h.run_id
    WHERE r.id=? AND r.set_id=? AND r.user_id=?`).bind(runId, setId, uid).first<HistoryRow>();
}
export function publicHistory(row: RunHistoryState): RunHistoryState {
  return {deadlineAt: row.deadlineAt, lockedAt: row.lockedAt, revealedAt: row.revealedAt,
    extensionStartedAt:row.extensionStartedAt,extensionLockedAt:row.extensionLockedAt};
}
// Avoid loading every frozen answer to authorize a directory, timeline or one asset.
export async function runState(db:D1Database,uid:string,setId:string,runId:string,entryId?:string) {
  if(entryId!==undefined)historyId(entryId);
  const row=await db.prepare(`SELECT h.run_id journalId,h.deadline_at deadlineAt,h.locked_at lockedAt,h.revealed_at revealedAt,
    x.started_at extensionStartedAt,x.locked_at extensionLockedAt
    FROM practice_set_runs r LEFT JOIN practice_run_history h ON h.run_id=r.id
    LEFT JOIN practice_run_extensions x ON x.run_id=h.run_id
    WHERE r.id=? AND r.set_id=? AND r.user_id=?
    ${entryId?'AND EXISTS (SELECT 1 FROM practice_set_questions e WHERE e.set_id=r.set_id AND e.id=?)':''}`)
    .bind(runId,setId,uid,...(entryId?[entryId]:[])).first<RunHistoryState & {journalId:string|null}>();
  if(!row)missing('找不到練習紀錄或題目');
  return row.journalId?publicHistory(row):null;
}
async function requireState(db:D1Database,uid:string,setId:string,runId:string,entryId?:string) {
  const state=await runState(db,uid,setId,runId,entryId);
  if(!state)missing('本輪沒有作答歷程');
  return state;
}
async function requireHistory(db: D1Database, uid: string, setId: string, runId: string, entryId?: string) {
  const row = await getRunHistory(db, uid, setId, runId);
  if (!row) missing('找不到作答歷程');
  if (entryId && !await db.prepare('SELECT 1 FROM practice_set_questions WHERE id=? AND set_id=?').bind(entryId, setId).first()) missing('找不到此題');
  return row;
}

export async function appendRunEvents(db: D1Database, uid: string, setId: string, runId: string, raw: unknown) {
  const history=await requireHistory(db, uid, setId, runId);
  const {events} = object(raw);
  if (!Array.isArray(events) || !events.length || events.length > 25) invalid('每批需包含 1 至 25 個事件');
  const now = new Date().toISOString();
  const normalized = events.map(rawEvent => {
    const v = object(rawEvent), kind = text(v.kind, 20, 'kind');
    if (!eventKinds.includes(kind)) invalid('未知作答事件');
    if (v.phase !== undefined && v.phase !== 'extension') invalid('未知作答階段');
    if (v.phase === 'extension' && !history.extensionStartedAt) conflict('尚未開始延長作答');
    return {eventId: historyId(v.eventId), entryId: historyId(v.entryId), deviceSession: historyId(v.deviceSession),
      sequence: integer(v.sequence, 0, Number.MAX_SAFE_INTEGER, 'sequence'), occurredAt: date(v.occurredAt),
      kind: kind as RunEvent['kind'], progress: readProgress(v.progress), ...(v.phase ? {phase:v.phase} : {})};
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

async function readFinalEntries(db:D1Database,setId:string,runId:string,raw:unknown,deadline?:string) {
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
  const frozen: Record<string, OfficialAnswer> = Object.create(null);
  if (deadline) {
    const received = (await db.prepare(`SELECT entry_id,event_json FROM (
      SELECT entry_id,event_json,row_number() OVER (PARTITION BY entry_id ORDER BY received_at DESC,rowid DESC) position
      FROM practice_run_events WHERE run_id=? AND received_at<? AND json_extract(event_json,'$.phase') IS NULL) WHERE position=1`)
      .bind(runId, deadline).all<{entry_id:string;event_json:string}>()).results;
    for (const event of received) {
      const progress=(JSON.parse(event.event_json) as RunEvent).progress;
      if(validAnswer(event.entry_id,progress.answer))frozen[event.entry_id]=progress;
    }
  } else {
    for (const [id, input] of Object.entries(entries)) {
      const v = object(input), progress = readProgress(v);
      if(!validAnswer(id,progress.answer))invalid('答案包含此題沒有的選項');
      frozen[id] = v.finalSnapshotId === undefined ? progress : {...progress, finalSnapshotId: historyId(v.finalSnapshotId),
        finalInkDigest: v.finalInkDigest === null ? null : checksum(v.finalInkDigest)};
    }
  }
  return frozen;
}
function entryAnswers(raw:string|null):Record<string,OfficialAnswer> { return JSON.parse(raw||'{}'); }

export async function lockRunHistory(db:D1Database,uid:string,setId:string,runId:string,raw:unknown) {
  let row=await requireHistory(db,uid,setId,runId);
  if(!row.lockedAt){
    const now=new Date().toISOString();
    const deadline=row.deadlineAt&&now>=row.deadlineAt?row.deadlineAt:undefined;
    const official=await readFinalEntries(db,setId,runId,raw,deadline);
    await db.prepare('UPDATE practice_run_history SET locked_at=?,official_json=? WHERE run_id=? AND locked_at IS NULL')
      .bind(deadline??now,JSON.stringify(official),runId).run();
    row = await requireHistory(db, uid, setId, runId);
  }
  return {...publicHistory(row), entries:entryAnswers(row.officialJson)};
}

export async function startRunExtension(db:D1Database,uid:string,setId:string,runId:string){
  const history=await requireHistory(db,uid,setId,runId);
  if(!history.deadlineAt || !history.lockedAt || history.revealedAt || history.extensionLockedAt) conflict('這一輪目前無法延長作答');
  await db.prepare(`INSERT OR IGNORE INTO practice_run_extensions(run_id,started_at)
    SELECT run_id,? FROM practice_run_history WHERE run_id=? AND locked_at IS NOT NULL AND revealed_at IS NULL AND deadline_at IS NOT NULL`)
    .bind(new Date().toISOString(),runId).run();
  const row=await requireHistory(db,uid,setId,runId);
  if(!row.extensionStartedAt || row.extensionLockedAt || row.revealedAt) conflict('這一輪目前無法延長作答');
  return {...publicHistory(row),entries:entryAnswers(row.officialJson)};
}

export async function endRunExtension(db:D1Database,uid:string,setId:string,runId:string,raw:unknown){
  let row=await requireHistory(db,uid,setId,runId);
  if(!row.extensionStartedAt)conflict('這一輪尚未開始延長作答');
  if(!row.extensionLockedAt){
    const entries=await readFinalEntries(db,setId,runId,raw);
    await db.prepare('UPDATE practice_run_extensions SET locked_at=?,answers_json=? WHERE run_id=? AND locked_at IS NULL')
      .bind(new Date().toISOString(),JSON.stringify(entries),runId).run();
    row=await requireHistory(db,uid,setId,runId);
  }
  return publicHistory(row);
}

export async function revealRunHistory(db: D1Database, uid: string, setId: string, runId: string) {
  const row = await requireHistory(db, uid, setId, runId);
  if (!row.lockedAt) conflict('需要先鎖定正式答案');
  await db.prepare(`UPDATE practice_run_history SET revealed_at=? WHERE run_id=? AND revealed_at IS NULL AND
    NOT EXISTS(SELECT 1 FROM practice_run_extensions WHERE run_id=practice_run_history.run_id AND locked_at IS NULL)`)
    .bind(new Date().toISOString(), runId).run();
  if(!(await requireHistory(db,uid,setId,runId)).revealedAt)conflict('請先結束延長作答');
}

async function pinnedContents(db:D1Database,setId:string) {
  const rows=(await db.prepare(`SELECT e.id,COALESCE(r.content_json,t.content_json) content FROM practice_set_questions e
    LEFT JOIN learning_question_revisions r ON r.id=e.revision_id LEFT JOIN text_practice_questions t ON t.id=e.text_question_id
    WHERE e.set_id=? ORDER BY e.position`).bind(setId).all<{id:string;content:string}>()).results;
  return rows.map(row=>({id:row.id,content:JSON.parse(row.content) as LearningContent}));
}
const canAutoGrade=(content:LearningContent)=>['single_choice','multiple_choice'].includes(content.questionType)&&content.correctAnswer?.kind==='choice';

function extensionResult(entryId:string,content:LearningContent,entry:OfficialAnswer,self:'correct'|'incorrect'|null):ExtensionAnswer {
  const automatic=canAutoGrade(content);
  const answer=entry.answer;
  const grade=automatic&&answer?gradePractice(content,answer):null;
  return {entryId,answer,durationMs:entry.durationMs,result:grade?.result??self??(answer||entry.finalInkDigest?'ungraded':'blank'),
    gradingMethod:grade?'automatic':self?'self':null};
}

export async function revealedEntryAnswers(db:D1Database,uid:string,setId:string,runId:string,entryId:string,content:LearningContent) {
  const key='$."'+historyId(entryId)+'"';
  const row=await db.prepare(`SELECT json_extract(h.official_json,?) official,json_extract(x.answers_json,?) extended,
    json_extract(x.self_results_json,?) self FROM practice_set_runs r JOIN practice_run_history h ON h.run_id=r.id
    LEFT JOIN practice_run_extensions x ON x.run_id=r.id AND x.locked_at IS NOT NULL
    WHERE r.id=? AND r.set_id=? AND r.user_id=? AND h.revealed_at IS NOT NULL`)
    .bind(key,key,key,runId,setId,uid).first<{official:string|null;extended:string|null;self:'correct'|'incorrect'|null}>();
  return {official:row?.official?JSON.parse(row.official) as OfficialAnswer:null,
    extension:row?.extended?extensionResult(entryId,content,JSON.parse(row.extended),row.self):null};
}

export async function revealedRunDetails(db:D1Database,uid:string,setId:string,runId:string):Promise<RevealedRunDetails>{
  const history=await requireHistory(db,uid,setId,runId);
  if(!history.revealedAt)conflict('揭示答案後可查看作答結果');
  const confidence:RevealedRunDetails['confidence']={};
  for(const [id,entry] of Object.entries(entryAnswers(history.officialJson)))if(entry.confidence)confidence[id]=entry.confidence;
  if(!history.extensionLockedAt||!history.extensionStartedAt)return {confidence,extension:[],extensionWallMs:null};
  const stage=await db.prepare('SELECT self_results_json FROM practice_run_extensions WHERE run_id=?').bind(runId).first<{self_results_json:string|null}>();
  const self:Record<string,'correct'|'incorrect'>=JSON.parse(stage?.self_results_json||'{}');
  const entries=entryAnswers(history.extensionJson), questions=await pinnedContents(db,setId);
  const extension=questions.flatMap(({id,content}):ExtensionAnswer[]=>{
    const entry=entries[id];
    if(!entry)return [];
    return [extensionResult(id,content,entry,self[id]??null)];
  });
  return {confidence,extension,extensionWallMs:Date.parse(history.extensionLockedAt)-Date.parse(history.extensionStartedAt)};
}
export async function gradeRunExtension(db:D1Database,uid:string,setId:string,runId:string,entryId:string,raw:unknown){
  const history=await requireHistory(db,uid,setId,runId,entryId);
  if(!history.revealedAt||!history.extensionLockedAt||!entryAnswers(history.extensionJson)[entryId])conflict('沒有可自評的延長作答');
  const question=(await pinnedContents(db,setId)).find(q=>q.id===entryId);
  if(!question||canAutoGrade(question.content))invalid('此題使用自動判分');
  const {result}=object(raw);
  if(result!=='correct'&&result!=='incorrect')invalid('請選擇答對或答錯');
  await db.prepare(`UPDATE practice_run_extensions SET self_results_json=json_set(COALESCE(self_results_json,'{}'),?,?) WHERE run_id=?`)
    .bind(`$."${entryId}"`,result,runId).run();
  return revealedRunDetails(db,uid,setId,runId);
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
  const phase = snapshotPhase(v.phase);
  if(phase==='extension'&&!row.extensionStartedAt)conflict('尚未開始延長作答');
  if(phase==='review'&&!row.revealedAt)conflict('揭示答案後才能加入訂正稿');
  const ink = v.ink == null ? null : inkData(v.ink), inkJson = ink ? JSON.stringify(ink) : null, key = ink ? await digest(ink) : v.digest == null ? null : checksum(v.digest);
  const now = new Date().toISOString();
  const frozen=entryAnswers(phase==='extension'?row.extensionJson:row.officialJson)[entryId];
  const committed = frozen?.finalSnapshotId === snapshotId && frozen?.finalInkDigest === key && frozen.durationMs === activeMs && reason === 'submit';
  const writes = inkJson ? [db.prepare('INSERT OR IGNORE INTO practice_run_ink(run_id,entry_id,digest,ink_json) VALUES(?,?,?,?)').bind(runId, entryId, key, inkJson)] : [];
  if(phase!=='official'){
    writes.push(db.prepare(`INSERT OR IGNORE INTO practice_run_phase_snapshots
      (run_id,entry_id,phase,snapshot_id,digest,active_ms,captured_at,reason,verified)
      SELECT ?,?,?,?,?,?,?,?,CASE WHEN ? OR (?='extension' AND EXISTS(
        SELECT 1 FROM practice_run_extensions WHERE run_id=? AND locked_at IS NULL)) THEN 1 ELSE 0 END
      WHERE ? IS NULL OR EXISTS(SELECT 1 FROM practice_run_ink WHERE run_id=? AND entry_id=? AND digest=?)`)
      .bind(runId,entryId,phase,snapshotId,key,activeMs,capturedAt,reason,committed||phase==='review'?1:0,phase,runId,key,runId,entryId,key));
    await db.batch(writes);
    const stored=await db.prepare(`SELECT snapshot_id snapshotId,digest,active_ms activeMs,captured_at capturedAt,reason,verified
      FROM practice_run_phase_snapshots WHERE run_id=? AND entry_id=? AND phase=? AND snapshot_id=?`)
      .bind(runId,entryId,phase,snapshotId).first<RunSnapshot>();
    return checkSnapshot(stored,key,activeMs,capturedAt,reason,snapshotId);
  }
  writes.push(db.prepare(`INSERT OR IGNORE INTO practice_run_snapshots
    (run_id,entry_id,snapshot_id,digest,active_ms,captured_at,received_at,reason,verified)
    SELECT run_id,?,?,?,?,?,?,?,CASE WHEN ? OR (locked_at IS NULL AND (deadline_at IS NULL OR ?<deadline_at)) THEN 1 ELSE 0 END
    FROM practice_run_history WHERE run_id=?
    AND (? IS NULL OR EXISTS (SELECT 1 FROM practice_run_ink WHERE run_id=? AND entry_id=? AND digest=?))`)
    .bind(entryId, snapshotId, key, activeMs, capturedAt, now, reason, committed ? 1 : 0, now, runId, key, runId, entryId, key));
  await db.batch(writes);
  const snapshot = await db.prepare(`SELECT snapshot_id snapshotId,digest,active_ms activeMs,captured_at capturedAt,reason,verified
    FROM practice_run_snapshots WHERE run_id=? AND entry_id=? AND snapshot_id=?`).bind(runId, entryId, snapshotId).first<RunSnapshot>();
  return checkSnapshot(snapshot,key,activeMs,capturedAt,reason,snapshotId);
}

function checkSnapshot(snapshot:RunSnapshot|null,key:string|null,activeMs:number,capturedAt:string,reason:string,snapshotId:string) {
  if (!snapshot) missing('需要先上傳筆跡');
  if (snapshot.digest !== key || snapshot.activeMs !== activeMs || snapshot.capturedAt !== capturedAt || snapshot.reason !== reason) conflict('草稿快照 ID 已使用');
  return {snapshotId,digest:key};
}
function snapshotPhase(value:unknown):RunPhase {
  if(value===undefined||value==='official')return 'official';
  if(value==='extension'||value==='review')return value;
  invalid('未知草稿階段');
}

export async function listRunHistory(db: D1Database, uid: string, setId: string, runId: string, query:Record<string,string>={}) {
  const history = await runState(db, uid, setId, runId,query.entryId);
  const {limit,cursor}=page({...query,limit:query.limit??'100'},100);
  const [offset]=cursor?timeCursor(cursor):['-1'];
  const after=integer(Number(offset),-1,100,'cursor');
  const number=query.questionNumber===undefined?undefined:integer(Number(query.questionNumber),1,100,'questionNumber');
  if(query.result!==undefined&&!['correct','incorrect','skipped','pending'].includes(query.result))invalid('未知正式作答結果');
  const filters:string[]=[],values:(number|string)[]=[];
  if(query.entryId){filters.push('e.id=?');values.push(query.entryId);}
  if(number){filters.push('e.position=?');values.push(number-1);}
  if(query.questionId!==undefined){
    filters.push("COALESCE(e.learning_question_id,'text:'||e.text_question_id)=?");
    values.push(text(query.questionId,200,'questionId'));
  }
  if(query.result){filters.push("COALESCE(p.result,'pending')=?");values.push(query.result);}
  const rows = (await db.prepare(`SELECT e.id entryId,e.position,e.position+1 questionNumber,COALESCE(e.learning_question_id,'text:'||e.text_question_id) questionId,
    COALESCE(p.result,'pending') result,p.duration_ms durationMs,
    (SELECT COUNT(*) FROM practice_run_snapshots s WHERE s.run_id=? AND s.entry_id=e.id) snapshots,
    (SELECT COUNT(*) FROM practice_run_phase_snapshots s WHERE s.run_id=? AND s.entry_id=e.id AND s.phase='extension') extensionSnapshots,
    (SELECT COUNT(*) FROM practice_run_phase_snapshots s WHERE s.run_id=? AND s.entry_id=e.id AND s.phase='review') reviewSnapshots,
    EXISTS(SELECT 1 FROM practice_run_reviews r LEFT JOIN practice_run_review_details d
      ON d.run_id=r.run_id AND d.review_key=r.review_key
      WHERE r.run_id=? AND r.review_key=e.id AND (r.reflection IS NOT NULL OR d.cause IS NOT NULL)) hasReview
    FROM practice_set_questions e LEFT JOIN practice_set_responses p ON p.run_id=? AND p.entry_id=e.id
    WHERE e.set_id=? AND e.position>? ${filters.length?'AND '+filters.join(' AND '):''} ORDER BY e.position LIMIT ?`)
    .bind(runId,runId,runId,runId,runId,setId,after,...values,limit+1)
    .all<{entryId:string;position:number;questionNumber:number;questionId:string;result:string;durationMs:number|null;snapshots:number;extensionSnapshots:number;reviewSnapshots:number;hasReview:number}>()).results;
  return {...history, historyAvailable:!!history,...paged(rows,limit,row=>timeKey(String(row.position),row.entryId))};
}

export async function runSnapshots(db: D1Database, uid: string, setId: string, runId: string, entryId: string, query: Record<string,string>) {
  await requireState(db, uid, setId, runId, entryId);
  const phase=snapshotPhase(query.phase);
  if(query.reason!==undefined&&!snapshotReasons.includes(query.reason))invalid('未知留存原因');
  if(query.verified!==undefined&&!['true','false'].includes(query.verified))invalid('verified 必須為 true 或 false');
  if(query.hasInk!==undefined&&!['true','false'].includes(query.hasInk))invalid('hasInk 必須為 true 或 false');
  const filter=[
    query.reason?'AND reason=?':'',
    query.verified!==undefined?'AND verified=?':'',
    query.hasInk===undefined?'':query.hasInk==='true'?'AND digest IS NOT NULL':'AND digest IS NULL',
  ].join(' ');
  const params=[...(query.reason?[query.reason]:[]),...(query.verified===undefined?[]:[query.verified==='true'?1:0])];
  const {limit,cursor} = page(query, 100), bound = query.atOrBeforeMs === undefined ? maxTime : integer(Number(query.atOrBeforeMs), 0, maxTime, 'atOrBeforeMs');
  if(phase==='review'&&query.atOrBeforeMs===undefined){
    const [at,id]=timeCursor(cursor);
    const rows=(await db.prepare(`SELECT snapshot_id snapshotId,digest,active_ms activeMs,captured_at capturedAt,reason,verified
      FROM practice_run_phase_snapshots WHERE run_id=? AND entry_id=? AND phase='review' AND (captured_at,snapshot_id)<(?,?) ${filter}
      ORDER BY captured_at DESC,snapshot_id DESC LIMIT ?`).bind(runId,entryId,at,id,...params,limit+1).all<RunSnapshot>()).results;
    return paged(rows.map(row=>({...row,phase})),limit,row=>timeKey(row.capturedAt,row.snapshotId));
  }
  const [ms,id] = timeCursor(cursor);
  const rows = (await db.prepare(`SELECT snapshot_id snapshotId,digest,active_ms activeMs,captured_at capturedAt,reason,verified
    FROM ${phase==='official'?'practice_run_snapshots':'practice_run_phase_snapshots'} WHERE run_id=? AND entry_id=?
    ${phase==='official'?'':'AND phase=?'} AND active_ms<=? AND (active_ms,snapshot_id)<(?,?) ${filter}
    ORDER BY active_ms DESC,snapshot_id DESC LIMIT ?`)
    .bind(runId,entryId,...(phase==='official'?[]:[phase]),bound,cursor?integer(Number(ms),0,maxTime,'cursor'):maxTime+1,id,...params,limit+1).all<RunSnapshot>()).results;
  return paged(rows.map(r=>({...r,phase})),limit,r=>timeKey(String(r.activeMs),r.snapshotId));
}
export async function getRunSnapshot(db:D1Database,uid:string,setId:string,runId:string,entryId:string,snapshotId:string,query:Record<string,string>) {
  await requireState(db,uid,setId,runId,entryId);
  const phase=snapshotPhase(query.phase);
  const row=await db.prepare(`SELECT snapshot_id snapshotId,digest,active_ms activeMs,captured_at capturedAt,reason,verified
    FROM ${phase==='official'?'practice_run_snapshots':'practice_run_phase_snapshots'} WHERE run_id=? AND entry_id=?
    ${phase==='official'?'':'AND phase=?'} AND snapshot_id=?`)
    .bind(runId,entryId,...(phase==='official'?[]:[phase]),historyId(snapshotId)).first<RunSnapshot>();
  if(!row)missing('找不到此階段的草稿快照');
  return {...row,phase};
}
export async function readRunInk(db: D1Database, uid: string, setId: string, runId: string, entryId: string, assetId: string) {
  await requireState(db, uid, setId, runId, entryId);
  const row = await db.prepare(`SELECT ink_json FROM practice_run_ink i WHERE run_id=? AND entry_id=? AND digest=?
    AND (EXISTS(SELECT 1 FROM practice_run_snapshots s WHERE s.run_id=i.run_id AND s.entry_id=i.entry_id AND s.digest=i.digest)
      OR EXISTS(SELECT 1 FROM practice_run_phase_snapshots s WHERE s.run_id=i.run_id AND s.entry_id=i.entry_id AND s.digest=i.digest))`)
    .bind(runId,entryId,checksum(assetId)).first<{ink_json:string}>();
  if (!row) missing('找不到草稿');
  return row.ink_json;
}
export async function readRunEvents(db: D1Database, uid: string, setId: string, runId: string, entryId: string | undefined, query: Record<string,string>) {
  const history=await requireState(db, uid, setId, runId, entryId);
  const {limit,cursor} = page(query,100), [at,sequence] = cursor ? timeCursor(cursor) : ['', '0'];
  if(query.phase!==undefined&&!['official','extension'].includes(query.phase))invalid('事件階段應為 official 或 extension');
  if(query.kind!==undefined&&!eventKinds.includes(query.kind))invalid('未知作答事件');
  const position=integer(Number(sequence),0,Number.MAX_SAFE_INTEGER,'cursor');
  const rows = (await db.prepare(`SELECT event_json,received_at,rowid position FROM practice_run_events
    WHERE run_id=? AND (received_at,rowid)>(?,?) ${entryId?'AND entry_id=?':''}
    ${query.phase?'AND COALESCE(json_extract(event_json,\'$.phase\'),\'official\')=?':''}
    ${query.kind?'AND json_extract(event_json,\'$.kind\')=?':''} ORDER BY received_at,rowid LIMIT ?`)
    .bind(runId,at,position,...(entryId?[entryId]:[]),...(query.phase?[query.phase]:[]),...(query.kind?[query.kind]:[]),limit+1)
    .all<{event_json:string;received_at:string;position:number}>()).results;
  const result = paged(rows,limit,r=>timeKey(r.received_at,String(r.position)));
  return {...result,items:result.items.map(r=>{
    const event=JSON.parse(r.event_json) as RunEvent;
    const cutoff=event.phase==='extension'?history.extensionLockedAt:history.lockedAt??history.deadlineAt;
    return {...event,phase:event.phase??'official',receivedAt:r.received_at,verified:!cutoff||r.received_at<cutoff};
  })};
}

export async function runReview(db: D1Database, uid: string, setId: string, runId: string, entryId: string | undefined, write?: {version: number; reflection: string | null; cause?:string|null}) {
  const history = await requireState(db,uid,setId,runId,entryId);
  if (!history.revealedAt) conflict('交卷後可儲存個人檢討');
  const key = entryId || '';
  if (write) {
    const version = integer(write.version,0,Number.MAX_SAFE_INTEGER,'version');
    const reflection=write.reflection===null?null:text(write.reflection,16_000,'reflection',true)||null;
    const cause=write.cause==null?null:text(write.cause,2000,'cause',true)||null;
    if(cause&&!entryId)invalid('卡住原因請填在該題檢討');
    const now = new Date().toISOString();
    if(version===0){
      const [result]=await db.batch([
        db.prepare('INSERT OR IGNORE INTO practice_run_reviews(run_id,review_key,entry_id,reflection,version,updated_at) VALUES(?,?,?,?,1,?)')
          .bind(runId,key,entryId??null,reflection,now),
        db.prepare(`INSERT OR IGNORE INTO practice_run_review_details(run_id,review_key,cause)
          SELECT run_id,review_key,? FROM practice_run_reviews WHERE run_id=? AND review_key=? AND changes()=1`).bind(cause,runId,key),
      ]);
      if(!result.meta.changes)return null;
    }else{
      const updates=[db.prepare('UPDATE practice_run_reviews SET reflection=?,version=version+1,updated_at=? WHERE run_id=? AND review_key=? AND version=?')
        .bind(reflection,now,runId,key,version)];
      if(write.cause!==undefined)updates.push(db.prepare(`INSERT INTO practice_run_review_details(run_id,review_key,cause)
        SELECT run_id,review_key,? FROM practice_run_reviews WHERE run_id=? AND review_key=? AND changes()=1
        ON CONFLICT(run_id,review_key) DO UPDATE SET cause=excluded.cause`).bind(cause,runId,key));
      const [result]=await db.batch(updates);
      if(!result.meta.changes)return null;
    }
  }
  return await db.prepare(`SELECT r.reflection,r.version,r.updated_at updatedAt,d.cause FROM practice_run_reviews r
    LEFT JOIN practice_run_review_details d ON d.run_id=r.run_id AND d.review_key=r.review_key WHERE r.run_id=? AND r.review_key=?`).bind(runId,key)
    .first<RunReview>() ?? {reflection:null,version:0};
}
