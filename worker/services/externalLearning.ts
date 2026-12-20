import type { LearningData, PersonalQuestionRef } from '../../src/types/learning';
import { emptyLearningData, validateLearningData } from '../../src/types/learning';
import { readLearningQuestion, saveLearningQuestion } from './learningQuestions';
import { digest, presentAttempt, scopeTopics } from './practice';
import type { Bindings } from '../types';
import { itemSearchIndexStatements } from './itemSearchIndex';
import { questionWeaknessSubject, weaknessIdsAllowed } from './weaknesses';
import type { ErrorReason } from '../../src/types/learning';

export class ExternalApiError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 503, public code: string, message: string) { super(message); }
}
export function invalid(message: string): never { throw new ExternalApiError(422, 'INVALID_REQUEST', message); }
export function missing(message = '找不到資料'): never { throw new ExternalApiError(404, 'NOT_FOUND', message); }
export function conflict(message: string): never { throw new ExternalApiError(409, 'CONFLICT', message); }
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('需要 JSON 物件');
  return value as Record<string, unknown>;
}
export function text(value: unknown, max: number, field: string, optional = false): string {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) invalid(`${field} 格式不正確`);
  return value.trim();
}
export function ids(value: unknown, max = 100): string[] {
  if (!Array.isArray(value) || value.length > max || value.some(v => typeof v !== 'string' || !v || v.length > 200)) invalid('ID 清單格式不正確');
  return [...new Set(value as string[])];
}
export function integer(value: unknown, min: number, max: number, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) invalid(`${field} 必須介於 ${min} 與 ${max}`);
  return value;
}
export function page(query: { limit?: string; cursor?: string }, max = 50) {
  const limit = query.limit === undefined ? 20 : integer(Number(query.limit), 1, max, 'limit');
  const cursor = query.cursor ?? '';
  if (cursor.length > 500) invalid('cursor 格式不正確');
  return { limit, cursor };
}
export function paged<T>(rows: T[], limit: number, key: (row: T) => string) {
  return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? key(rows[limit - 1]) : null, hasMore: rows.length > limit };
}
export function timeCursor(cursor:string):[string,string] {
  if(!cursor)return ['9999','z'];
  try{const values=JSON.parse(atob(cursor));if(Array.isArray(values)&&values.length===2&&values.every(value=>typeof value==='string'&&value.length<=200))return values as [string,string];}catch{/* invalid cursor */}
  invalid('cursor 格式不正確');
}
export const timeKey=(at:string,id:string)=>btoa(JSON.stringify([at,id]));
export function qualifiedId(ref: PersonalQuestionRef) { return ref.kind === 'owned' ? `owned:${ref.itemId}` : `saved:${ref.savedRefId}`; }
export async function resolvePersonalRef(db: D1Database, uid: string, id: string): Promise<PersonalQuestionRef> {
  if (id.startsWith('owned:')) return { kind: 'owned', itemId: id.slice(6) };
  if (id.startsWith('saved:')) return { kind: 'saved', savedRefId: id.slice(6) };
  const row = await db.prepare('SELECT item_id,saved_ref_id FROM learning_questions WHERE id=? AND user_id=?').bind(id, uid).first<{item_id: string | null; saved_ref_id: string | null}>();
  if (!row) missing('找不到題目');
  return row.item_id ? { kind: 'owned', itemId: row.item_id } : { kind: 'saved', savedRefId: row.saved_ref_id! };
}

type PersonalRow = { id: string; kind: 'owned' | 'saved'; topic_id: string | null; status: string; tags: string | null; source: string | null;
  starred: number; created_at: string; updated_at: string; typed_notes: string | null; notes_seq: number; draw_seq: number; has_ink: number;
  learning_id: string | null; revision_id: string | null; confirmation_status: string | null; row_version: number | null; metadata_version: number;
  content_json: string | null; personal_json: string | null; legacy_text: string | null };

const ownedRows = `SELECT 'owned:'||i.id id,'owned' kind,i.topic_id,i.status,i.keywords tags,i.source,i.starred,i.created_at,i.updated_at,
 i.typed_notes,i.notes_seq,i.draw_seq,CASE WHEN i.draw_data IS NOT NULL AND length(i.draw_data)>2 THEN 1 ELSE 0 END has_ink,
 q.id learning_id,q.current_revision_id revision_id,q.confirmation_status,q.row_version,i.content_seq metadata_version,r.content_json,r.personal_json,t.ocr_text legacy_text
 FROM items i LEFT JOIN learning_questions q ON q.item_id=i.id AND q.user_id=i.user_id
 LEFT JOIN learning_question_revisions r ON r.id=q.current_revision_id LEFT JOIN item_texts t ON t.item_id=i.id AND t.user_id=i.user_id AND t.source_content_seq=i.content_seq
 WHERE i.user_id=?`;
const savedRows = `SELECT 'saved:'||s.id id,'saved' kind,s.personal_topic_id topic_id,s.status,COALESCE(NULLIF(s.personal_tags,'[]'),ss.source_tags) tags,ss.source_label source,s.starred,s.downloaded_at created_at,s.updated_at,
 pw.typed_notes,COALESCE(pw.notes_seq,0) notes_seq,COALESCE(pw.draw_seq,0) draw_seq,CASE WHEN pw.draw_asset_id IS NOT NULL THEN 1 ELSE 0 END has_ink,
 q.id learning_id,q.current_revision_id revision_id,q.confirmation_status,q.row_version,s.row_version metadata_version,r.content_json,r.personal_json,ss.source_text legacy_text
 FROM saved_refs s JOIN saved_snapshots ss ON ss.id=s.current_snapshot_id AND ss.saved_ref_id=s.id
 LEFT JOIN personal_workspaces pw ON pw.saved_ref_id=s.id AND pw.user_id=s.user_id
 LEFT JOIN learning_questions q ON q.saved_ref_id=s.id AND q.user_id=s.user_id LEFT JOIN learning_question_revisions r ON r.id=q.current_revision_id WHERE s.user_id=?`;

export function parseTags(value: string | null): string[] { try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed.filter(v => typeof v === 'string') : []; } catch { return []; } }
function present(row: PersonalRow, full: boolean) {
  const data = row.content_json && row.personal_json ? { content: JSON.parse(row.content_json), personal: JSON.parse(row.personal_json) } as LearningData : emptyLearningData();
  if (!row.content_json) data.content.ocrText = row.legacy_text || null;
  const path = `/api/v1/questions/${encodeURIComponent(row.id)}`;
  return { id: row.id, origin: row.kind, learningId: row.learning_id, revisionId: row.revision_id, confirmationStatus: row.confirmation_status || 'ai',
    rowVersion: row.row_version || 0, metadataVersion: row.metadata_version, topicId: row.topic_id, status: row.status,
    tags: parseTags(row.tags), source: row.source, starred: !!row.starred, createdAt: row.created_at, updatedAt: row.updated_at,
    imageUrl: `${path}/image`, inkUrl: row.has_ink ? `${path}/ink` : null, correctionImageUrl: `${path}/correction-image`,
    ...(full ? { ...data, notes: row.typed_notes || '', notesVersion: row.notes_seq, inkVersion: row.draw_seq } : { preview: data.content.ocrText?.slice(0, 250) || null }) };
}

export async function listPersonalQuestions(db: D1Database, uid: string, query: Record<string, string>) {
  const { limit, cursor } = page(query);
  const scope = query.subjectId ? (await scopeTopics(db, uid, { subjectId: query.subjectId, topicId: query.topicId })).ids : null;
  if (query.topicId && !scope) invalid('請同時提供 subjectId');
  if (query.status && !['processing','unsolved','resolved','archived'].includes(query.status)) invalid('status 不正確');
  if (query.origin && !['owned','saved'].includes(query.origin)) invalid('origin 不正確');
  const keyword = query.q?.trim() || '';
  if (keyword.length > 200) invalid('q 過長');
  if(cursor&&!/^(owned|saved):.+$/.test(cursor))invalid('cursor 格式不正確');
  const scopeJson=scope?JSON.stringify(scope):null;
  const rows:PersonalRow[]=[];
  // Traverse owned then saved by each source's indexed primary key; do not re-read earlier pages.
  for(const kind of ['owned','saved'] as const){
    if(query.origin&&query.origin!==kind||cursor.startsWith('saved:')&&kind==='owned')continue;
    const isOwned=kind==='owned',alias=isOwned?'i':'s',topic=isOwned?'i.topic_id':'s.personal_topic_id',tags=isOwned?'i.keywords':"COALESCE(NULLIF(s.personal_tags,'[]'),ss.source_tags)",source=isOwned?'i.source':'ss.source_label',legacy=isOwned?'t.ocr_text':'ss.source_text';
    const pivot=cursor.startsWith(kind+':')?cursor.slice(6):'';
    const selected=(await db.prepare(`${isOwned?ownedRows:savedRows} AND ${alias}.id>? AND (? IS NULL OR ${topic} IN (SELECT value FROM json_each(?)))
      AND (?='' OR ${alias}.status=?) AND (?='' OR instr(lower(COALESCE(r.content_json,${legacy},'')||COALESCE(${tags},'')||COALESCE(${source},'')),lower(?))>0)
      ORDER BY ${alias}.id LIMIT ?`).bind(uid,pivot,scopeJson,scopeJson,query.status||'',query.status||'',keyword,keyword,limit+1-rows.length).all<PersonalRow>()).results;
    rows.push(...selected);if(rows.length>limit)break;
  }
  const paginated = paged(rows, limit, row => row.id);
  return { ...paginated, items: paginated.items.map(row => present(row, query.include === 'full')) };
}

export async function personalDetail(db: D1Database, uid: string, id: string) {
  const ref = await resolvePersonalRef(db, uid, id);
  const row=ref.kind==='owned'?await db.prepare(`${ownedRows} AND i.id=?`).bind(uid,ref.itemId).first<PersonalRow>()
    :await db.prepare(`${savedRows} AND s.id=?`).bind(uid,ref.savedRefId).first<PersonalRow>();
  if (!row) missing('找不到題目');
  const learning = await readLearningQuestion(db, uid, ref);
  return { ...present(row, true), ...learning, id: row.id, learningId: learning.id, revisionId: learning.revisionId,
    notes:row.typed_notes||'',notesVersion:row.notes_seq,inkVersion:row.draw_seq };
}

export async function questionRevisions(db: D1Database, uid: string, id: string, query: Record<string,string>) {
  const question = await personalDetail(db, uid, id), { limit, cursor } = page(query);
  const before = cursor ? integer(Number(cursor), 1, Number.MAX_SAFE_INTEGER, 'cursor') : Number.MAX_SAFE_INTEGER;
  const rows = (await db.prepare(`SELECT r.id,r.revision_no revisionNo,r.content_json,r.personal_json,r.source_version sourceVersion,r.created_by createdBy,r.created_at createdAt,
    CASE WHEN EXISTS(SELECT 1 FROM external_question_changes x WHERE x.revision_id=r.id AND x.user_id=q.user_id) THEN 'external_ai'
    WHEN EXISTS(SELECT 1 FROM external_question_changes x JOIN learning_corrections c ON c.id=x.correction_id WHERE c.adopted_revision_id=r.id AND x.user_id=q.user_id) THEN 'external_suggestion_confirmed' ELSE r.created_by END source
    FROM learning_question_revisions r JOIN learning_questions q ON q.id=r.learning_question_id WHERE q.user_id=? AND q.id=? AND r.revision_no<? ORDER BY r.revision_no DESC LIMIT ?`)
    .bind(uid, question.learningId, before, limit + 1).all<{id:string;revisionNo:number;content_json:string;personal_json:string;sourceVersion:string;createdBy:string;createdAt:string;source:string}>()).results;
  const result = paged(rows, limit, row => String(row.revisionNo));
  return { ...result, items: result.items.map(({content_json,personal_json,...row}) => ({ ...row, content: JSON.parse(content_json), personal: JSON.parse(personal_json) })) };
}

export async function listAttempts(db: D1Database, uid: string, query: Record<string,string>) {
  const { limit, cursor } = page(query);
  const question = query.questionId ? await personalDetail(db,uid,query.questionId) : null;
  const scope = query.subjectId ? (await scopeTopics(db,uid,{subjectId:query.subjectId,topicId:query.topicId})).ids : null;
  const [before,id]=timeCursor(cursor);
  const rows = (await db.prepare(`SELECT p.*,es.key_prefix external_key_prefix FROM practice_attempts p JOIN learning_questions q ON q.id=p.learning_question_id AND q.user_id=p.user_id
    LEFT JOIN items i ON i.id=q.item_id LEFT JOIN saved_refs s ON s.id=q.saved_ref_id
    LEFT JOIN external_attempt_sources es ON es.attempt_id=p.id
    WHERE p.user_id=? AND (p.answered_at,p.id)<(?,?) AND (?=0 OR p.learning_question_id=?) AND (? IS NULL OR COALESCE(i.topic_id,s.personal_topic_id) IN (SELECT value FROM json_each(?)))
    AND (?='' OR p.answered_at>=?) AND (?='' OR p.answered_at<=?) AND (?=1 OR p.voided_at IS NULL) ORDER BY p.answered_at DESC,p.id DESC LIMIT ?`)
    .bind(uid,before,id,question ? 1 : 0, question?.learningId ?? null, scope ? JSON.stringify(scope) : null,scope ? JSON.stringify(scope) : null,
      query.from || '',query.from || '',query.to || '',query.to || '',query.includeVoided === 'true' ? 1 : 0,limit+1).all<Record<string,string|number|null>>()).results;
  const result = paged(rows,limit,row=>timeKey(String(row.answered_at),String(row.id)));
  return { ...result, items: result.items.map(row=>({...presentAttempt(row),source:row.external_key_prefix?'external_ai':'website'})) };
}

export async function readInk(env: Bindings, uid: string, ref: PersonalQuestionRef): Promise<unknown> {
  if (ref.kind === 'owned') {
    const row = await env.DB.prepare('SELECT draw_data FROM items WHERE id=? AND user_id=?').bind(ref.itemId,uid).first<{draw_data:string|null}>();
    if (!row) missing();
    return row.draw_data ? JSON.parse(row.draw_data) : null;
  }
  const row = await env.DB.prepare(`SELECT a.storage_key FROM saved_refs s LEFT JOIN personal_workspaces pw ON pw.saved_ref_id=s.id AND pw.user_id=s.user_id
    LEFT JOIN asset_refs ar ON ar.workspace_id=pw.id AND ar.asset_id=pw.draw_asset_id AND ar.role='personal_draw'
    LEFT JOIN assets a ON a.id=ar.asset_id AND a.state='ready' WHERE s.id=? AND s.user_id=?`).bind(ref.savedRefId,uid).first<{storage_key:string|null}>();
  if (!row) missing();
  if (!row.storage_key) return null;
  const blob = await env.STORAGE.get(row.storage_key);
  if (!blob) throw new ExternalApiError(503,'INK_UNAVAILABLE','筆跡暫時無法取得');
  return blob.json();
}

/** External edits stay AI-origin; confirmed data and explicitly accepted reasons are protected. */
export async function updatePersonalRecognition(db: D1Database, uid: string, id: string, raw: unknown, keyPrefix: string) {
  const body = object(raw), question = await personalDetail(db, uid, id);
  const ref = question.ref;
  if (typeof body.id !== 'string' || !/^[\w-]{1,200}$/.test(body.id)) invalid('需提供唯一操作 id');
  const hash = await digest({id: question.id, body});
  const findOperation=()=>db.prepare('SELECT request_hash,revision_id,correction_id FROM external_question_changes WHERE id=? AND user_id=?').bind(body.id,uid).first<{request_hash:string;revision_id:string|null;correction_id:string|null}>();
  const previous=async()=>{const existing=await findOperation();if(!existing)return null;if(existing.request_hash!==hash)conflict('操作 id 已用於其他內容');return existing.correction_id?{status:'suggested',suggestionId:existing.correction_id}:{status:'updated',revisionId:existing.revision_id};};
  const existing = await previous(); if(existing)return existing;
  if(question.correction?.status==='pending')conflict('題目正在進行訂正辨識，請稍後重試');
  if (body.expectedRowVersion !== question.rowVersion || body.expectedSourceVersion !== question.sourceVersion) conflict('題目已變更，請重新讀取');
  const content = { ...question.content, ...object(body.content ?? {}) };
  const personal = { ...question.personal };
  if (body.correctionSummary !== undefined) personal.correctionSummary = text(body.correctionSummary,6000,'correctionSummary',true);
  if (body.errorReasons !== undefined) {
    if (!Array.isArray(body.errorReasons) || body.errorReasons.length > 12) invalid('錯因最多 12 項');
    const protectedReasons = personal.errorReasons.filter(r=>r.origin==='user'||r.accepted===true);
    const candidates:ErrorReason[]=body.errorReasons.map(reason=>{
      const value:Record<string,unknown>=typeof reason==='string'?{text:reason}:object(reason);
      return {text:text(value.text,1000,'errorReason'),origin:'ai',basis:'inferred_from_context',
        ...(value.weaknessId?{weaknessId:text(value.weaknessId,100,'weaknessId')}:{ }),...(value.clue?{clue:text(value.clue,300,'clue')}:{ }),...(value.target?{target:text(value.target,240,'target')}:{ })};
    });
    const candidateIds=[...new Set(candidates.flatMap(r=>r.weaknessId?[r.weaknessId]:[]))];
    if(!await weaknessIdsAllowed(db,uid,await questionWeaknessSubject(db,uid,ref),candidateIds))invalid('弱點 ID 不屬於此帳號或科目');
    personal.errorReasons=[...protectedReasons,...candidates];
  }
  let data: LearningData;
  try { data = validateLearningData({ content, personal }); } catch (error) { invalid((error as Error).message); }
  const suggestion=question.confirmationStatus==='confirmed'||ref.kind==='saved'||personal.errorReasons.some(r=>r.accepted||r.origin==='user'||r.weaknessId);
  if (body.dryRun === true) return {status:'preview', action:suggestion?'suggest':'update', data};
  // Saved personal corrections must not be discarded by the general AI recognition path.
  if (suggestion) {
    const correctionId=crypto.randomUUID(),now=new Date().toISOString(),item=ref.kind==='owned'?ref.itemId:null,saved=ref.kind==='saved'?ref.savedRefId:null;
    try{await db.batch([
      db.prepare(`INSERT INTO learning_corrections(id,user_id,item_id,saved_ref_id,input_hash,source_version,base_row_version,status,data_json,model_version,run_token,lease_until,created_at)
        VALUES(?,?,?,?,?,?,?,'complete',?,'external-ai',?,?,?)`).bind(correctionId,uid,item,saved,`external:${hash}`,question.sourceVersion,question.rowVersion,JSON.stringify(data),crypto.randomUUID(),now,now),
      db.prepare(`INSERT INTO external_question_changes(id,user_id,item_id,saved_ref_id,base_row_version,source_version,correction_id,key_prefix,created_at,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .bind(body.id,uid,item,saved,question.rowVersion,question.sourceVersion,correctionId,keyPrefix,now,hash),
    ]);}catch(error){const winner=await previous();if(winner)return winner;throw error;}
    return {status:'suggested',suggestionId:correctionId};
  }
  try { const updated=await saveLearningQuestion(db,uid,ref,{expectedRowVersion:question.rowVersion,expectedSourceVersion:question.sourceVersion,data,
    externalChange:{id:body.id,keyPrefix,requestHash:hash}},'ai');return {status:'updated',revisionId:updated.revisionId,question:updated}; }
  catch (error) {const winner=await previous();if(winner)return winner;throw error;}
}

export async function updatePersonalMetadata(db:D1Database,uid:string,id:string,raw:unknown,keyPrefix:string,operation:'metadata'|'append_note') {
  const body=object(raw),question=await personalDetail(db,uid,id),ref=question.ref,owned=ref.kind==='owned',sourceId=owned?ref.itemId:ref.savedRefId;
  const op=text(body.id,100,'id');if(!/^[\w-]+$/.test(op))invalid('操作 id 格式不正確');
  const hash=await digest({operation,target:question.id,body}),lookup=()=>db.prepare('SELECT request_hash,version FROM external_metadata_changes WHERE id=? AND user_id=?').bind(op,uid).first<{request_hash:string;version:number}>();
  const prior=await lookup();if(prior){if(prior.request_hash!==hash)conflict('操作 id 已使用');return {status:'updated',version:prior.version};}
  const fields:string[]=[],values:(string|number|null)[]=[];
  let table=owned?'items':'saved_refs',column='id',versionCol=owned?'content_seq':'row_version',expected=question.metadataVersion;
  if(operation==='append_note') {
    expected=question.notesVersion;table=owned?'items':'personal_workspaces';column=owned?'id':'saved_ref_id';versionCol='notes_seq';
    if(body.expectedNotesVersion!==expected)conflict('筆記已修改，請重新讀取');
    const note=text(body.text,16000,'text'),combined=[question.notes,`[外部 AI 補充]\n${note}`].filter(Boolean).join('\n\n');
    if(new TextEncoder().encode(combined).length>65536)invalid('筆記超過長度限制');
    fields.push('typed_notes=?');values.push(combined);
  } else {
    if(body.expectedMetadataVersion!==expected)conflict('題目資料已修改，請重新讀取');
    if(body.tags!==undefined){const tags=ids(body.tags,100).map(tag=>tag.trim()).filter(Boolean);fields.push(owned?'keywords=?':'personal_tags=?');values.push(JSON.stringify([...new Set(tags)]));if(owned){fields.push('keyword_tokens=?');values.push(tags.join(' '));}}
    if(body.source!==undefined){if(!owned)invalid('存入題的來源資料採保留版本，不可修改');fields.push('source=?');values.push(text(body.source,2000,'source',true));}
    if(body.starred!==undefined){if(typeof body.starred!=='boolean')invalid('starred 格式不正確');fields.push('starred=?');values.push(body.starred?1:0);}
    if(body.topicId!==undefined){const topic=body.topicId===null?null:text(body.topicId,200,'topicId');if(topic&&!await db.prepare('SELECT id FROM taxonomies WHERE id=? AND (user_id IS NULL OR user_id=?)').bind(topic,uid).first())invalid('分類無效');fields.push(owned?'topic_id=?':'personal_topic_id=?');values.push(topic);if(!owned)fields.push("classification_state='manual'");}
  }
  if(!fields.length)invalid('沒有可更新欄位');
  const bump=operation==='append_note'||body.tags!==undefined||body.source!==undefined||body.topicId!==undefined;
  const version=expected+(bump?1:0),now=new Date().toISOString();
  if(body.dryRun===true)return {status:'preview',version,operation};
  const gate='EXISTS(SELECT 1 FROM external_metadata_changes WHERE id=? AND user_id=? AND request_hash=?)';
  const statements=[db.prepare(`INSERT INTO external_metadata_changes(id,user_id,item_id,saved_ref_id,operation,version,key_prefix,created_at,request_hash)
    SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ${table} WHERE ${column}=? AND user_id=? AND ${versionCol}=?)`)
    .bind(op,uid,owned?sourceId:null,owned?null:sourceId,operation,version,keyPrefix,now,hash,sourceId,uid,expected),
    db.prepare(`UPDATE ${table} SET ${fields.join(',')}${bump?`,${versionCol}=${versionCol}+1`:''},updated_at=CURRENT_TIMESTAMP WHERE ${column}=? AND user_id=? AND ${versionCol}=? AND ${gate}`)
      .bind(...values,sourceId,uid,expected,op,uid,hash)];
  if(owned){
    if(operation==='metadata'&&bump)statements.push(db.prepare(`UPDATE item_texts SET source_content_seq=? WHERE item_id=? AND user_id=? AND source_content_seq=? AND ${gate}`).bind(version,sourceId,uid,expected,op,uid,hash));
    statements.push(...itemSearchIndexStatements(db,sourceId,uid));
  }
  try{const results=await db.batch(statements);if(!results[0].meta.changes||!results[1].meta.changes)conflict('資料已修改，請重新讀取');}
  catch(error){const winner=await lookup();if(winner?.request_hash===hash)return {status:'updated',version:winner.version};throw error;}
  return {status:'updated',version};
}
