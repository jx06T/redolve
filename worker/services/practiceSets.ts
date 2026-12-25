import { validateLearningData, type LearningContent, type LearningAnswer } from '../../src/types/learning';
import { gradePractice } from '../../src/types/practice';
import { digest, scopeTopics, submitAttempt } from './practice';
import { conflict, ids, integer, invalid, missing, object, page, paged, personalDetail, text, timeCursor, timeKey, parseTags } from './externalLearning';
import { weaknessIdsAllowed } from './weaknesses';
import { listWeaknesses } from './weaknesses';
import { createAIService } from './ai';
import type { Bindings } from '../types';
import type { GenerationInput } from './ai/practiceGenerationPrompt';
import { ExternalApiError } from './externalLearning';
import type { TextQuestion, SetSettings, PracticeSet } from '../../src/types/practiceSet';
import type { OfficialAnswer } from '../../src/types/practiceRunHistory';
import { getRunHistory, publicHistory, runState } from './practiceRunHistory';

type EntryRow = {id:string;position:number;learning_question_id:string|null;revision_id:string|null;text_question_id:string|null;weakness_ids_json:string;content_json:string;tags_json:string;item_id:string|null;saved_ref_id:string|null;origin:'ai'|'external'|null;explanation:string|null};
type SetRow = {id:string;subject_id:string;title:string;settings_json:string;version:number;created_at:string;updated_at:string;request_hash:string};
type TextRow = { id:string;subject_id:string;topic_id:string|null;origin:'ai'|'external';content_json:string;tags_json:string;explanation:string;source:string;model:string|null;created_at:string;request_hash:string };
const opId = (value:unknown) => { if (typeof value!=='string'||!/^[\w-]{1,80}$/.test(value)) invalid('請提供唯一 id（最多 80 字元）'); return value; };
export async function subject(db:D1Database,uid:string,id:unknown) {
  const subjectId=text(id,200,'subjectId');
  if (!await db.prepare('SELECT id FROM taxonomies WHERE id=? AND parent_id IS NULL AND (user_id=? OR user_id IS NULL)').bind(subjectId,uid).first()) missing('找不到科目');
  return subjectId;
}
export function questionContent(raw: unknown): LearningContent {
  try {
    const content = validateLearningData({content:raw,personal:{originalAnswer:null,errorReasons:[]}}).content;
    if (!content.ocrText || !content.correctAnswer) invalid('純文字題目須提供題文與正解');
    return content;
  } catch (error) { invalid((error as Error).message); }
}
export const presentText = (row:TextRow):TextQuestion => ({id:`text:${row.id}`,subjectId:row.subject_id,topicId:row.topic_id,origin:row.origin,
  content:JSON.parse(row.content_json),tags:JSON.parse(row.tags_json),explanation:row.explanation,source:row.source,model:row.model,createdAt:row.created_at});
export async function getTextQuestion(db:D1Database,uid:string,id:string) {
  const row=await db.prepare('SELECT * FROM text_practice_questions WHERE id=? AND user_id=?').bind(id.replace(/^text:/,''),uid).first<TextRow>();
  if (!row) missing('找不到練習題');
  const sources=(await db.prepare(`SELECT s.learning_question_id questionId,s.revision_id revisionId FROM text_practice_question_sources s
    JOIN learning_questions q ON q.id=s.learning_question_id AND q.user_id=? WHERE s.text_question_id=?`).bind(uid,row.id).all()).results;
  return {...presentText(row),sourceQuestions:sources};
}
export async function listTextQuestions(db:D1Database,uid:string,q:Record<string,string>) {
  const {limit,cursor}=page(q);
  const rows=(await db.prepare(`SELECT t.* FROM text_practice_questions t WHERE t.user_id=? AND t.id>? AND (?='' OR t.subject_id=?) AND (?='' OR t.origin=?)
    AND (?=0 OR EXISTS(SELECT 1 FROM practice_set_questions e JOIN practice_sets s ON s.id=e.set_id AND s.user_id=t.user_id JOIN practice_set_responses r ON r.entry_id=e.id WHERE e.text_question_id=t.id AND r.result='incorrect')) ORDER BY t.id LIMIT ?`)
    .bind(uid,cursor.replace(/^text:/,''),q.subjectId||'',q.subjectId||'',q.origin||'',q.origin||'',q.missed==='true'?1:0,limit+1).all<TextRow>()).results;
  const result=paged(rows,limit,r=>`text:${r.id}`);return {...result,items:result.items.map(presentText)};
}
async function prepareText(db:D1Database,uid:string,raw:unknown,by:string,now:string) {
  const v=object(raw),id=opId(v.id),subjectId=await subject(db,uid,v.subjectId),topicId=v.topicId==null?null:text(v.topicId,200,'topicId');
  if(topicId) await scopeTopics(db,uid,{subjectId,topicId});
  if(v.origin!=='ai'&&v.origin!=='external') invalid('origin 須為 ai 或 external');
  const content=questionContent(v.content),tags=ids(v.tags??[],20),explanation=text(v.explanation,12000,'explanation',true),source=text(v.source,500,'source',true),model=text(v.model,200,'model',true)||null;
  const sourceIds=ids(v.sourceQuestionIds??[],10),sourceRefs=[];
  for(const sourceId of sourceIds){const q=await personalDetail(db,uid,sourceId);if(!q.learningId||!q.revisionId||!q.topicId||!(await scopeTopics(db,uid,{subjectId})).ids.includes(q.topicId))invalid('參考原題須具備同科目可用版本');sourceRefs.push({id:q.learningId,revisionId:q.revisionId});}
  const hash=await digest({id,subjectId,topicId,origin:v.origin,content,tags,explanation,source,model,sourceIds});
  const statement=db.prepare(`INSERT INTO text_practice_questions(id,user_id,subject_id,topic_id,origin,content_json,tags_json,explanation,source,model,created_at,request_hash,created_by)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,uid,subjectId,topicId,v.origin,JSON.stringify(content),JSON.stringify(tags),explanation,source,model,now,hash,by);
  const sourceStatements=[...new Map(sourceRefs.map(q=>[q.id,q])).values()].map(q=>db.prepare('INSERT INTO text_practice_question_sources(text_question_id,learning_question_id,revision_id,created_at) VALUES(?,?,?,?)').bind(id,q.id,q.revisionId,now));
  return {id,hash,statement,sourceStatements};
}
export async function createTextQuestion(db:D1Database,uid:string,raw:unknown,by:string) {
  const prepared=await prepareText(db,uid,raw,by,new Date().toISOString());
  const existing=await db.prepare('SELECT request_hash FROM text_practice_questions WHERE id=? AND user_id=?').bind(prepared.id,uid).first<{request_hash:string}>();
  if(existing){if(existing.request_hash!==prepared.hash) conflict('題目 id 已使用');return getTextQuestion(db,uid,prepared.id);}
  try { await db.batch([prepared.statement,...prepared.sourceStatements]); } catch { const winner=await db.prepare('SELECT request_hash FROM text_practice_questions WHERE id=? AND user_id=?').bind(prepared.id,uid).first<{request_hash:string}>();if(winner?.request_hash!==prepared.hash) conflict('題目 id 已使用'); }
  return getTextQuestion(db,uid,prepared.id);
}
function settings(raw:unknown):SetSettings {
  const value=object(raw??{});
  for(const key of ['hideTags','hideAnswers','hideHints']) if(value[key]!==undefined&&typeof value[key]!=='boolean') invalid(`${key} 格式不正確`);
  return {timeLimitMinutes:value.timeLimitMinutes==null?null:integer(value.timeLimitMinutes,1,600,'timeLimitMinutes'),hideTags:value.hideTags!==false,hideAnswers:value.hideAnswers!==false,hideHints:value.hideHints!==false};
}
function presentSet(row:SetRow) { return {id:row.id,subjectId:row.subject_id,title:row.title,settings:JSON.parse(row.settings_json) as SetSettings,version:row.version,createdAt:row.created_at,updatedAt:row.updated_at}; }
export async function listPracticeSets(db:D1Database,uid:string,query:Record<string,string>) {
  const {limit,cursor}=page(query);
  const before=timeCursor(cursor);
  const rows=(await db.prepare(`SELECT s.*, (SELECT COUNT(*) FROM practice_set_questions q WHERE q.set_id=s.id) question_count,
    (SELECT MAX(r.completed_at) FROM practice_set_runs r WHERE r.set_id=s.id AND r.user_id=s.user_id) last_completed_at
    FROM practice_sets s WHERE s.user_id=? AND (s.created_at,s.id)<(?,?) AND (?='' OR s.subject_id=?) ORDER BY s.created_at DESC,s.id DESC LIMIT ?`)
    .bind(uid,...before,query.subjectId||'',query.subjectId||'',limit+1).all<SetRow&{question_count:number;last_completed_at:string|null}>()).results;
  const result=paged(rows,limit,r=>timeKey(r.created_at,r.id));return {...result,items:result.items.map(row=>({...presentSet(row),questionCount:row.question_count,lastCompletedAt:row.last_completed_at}))};
}
async function setRow(db:D1Database,uid:string,id:string) {
  const row=await db.prepare('SELECT * FROM practice_sets WHERE id=? AND user_id=?').bind(id,uid).first<SetRow>();if(!row) missing('找不到練習題組');return row;
}
export async function listPracticeSetRuns(db:D1Database,uid:string,setId:string,query:Record<string,string>) {
  await setRow(db,uid,setId);
  const {limit,cursor}=page({...query,limit:query.limit??'100'},100), before=timeCursor(cursor);
  const rows=(await db.prepare(`WITH recent AS (
    SELECT id,set_id,started_at,completed_at FROM practice_set_runs
    WHERE user_id=? AND set_id=? AND (started_at,id)<(?,?) ORDER BY started_at DESC,id DESC LIMIT ?
  ) SELECT recent.id,recent.set_id setId,recent.started_at startedAt,recent.completed_at completedAt,
    EXISTS(SELECT 1 FROM practice_run_history h WHERE h.run_id=recent.id) historyAvailable,
    SUM(CASE WHEN p.result='correct' THEN 1 ELSE 0 END) correct,
    SUM(CASE WHEN p.result='incorrect' THEN 1 ELSE 0 END) incorrect,
    SUM(CASE WHEN p.result='skipped' THEN 1 ELSE 0 END) skipped,COALESCE(SUM(p.duration_ms),0) durationMs
    FROM recent LEFT JOIN practice_set_responses p ON p.run_id=recent.id
    GROUP BY recent.id ORDER BY recent.started_at DESC,recent.id DESC`).bind(uid,setId,...before,limit+1)
    .all<{id:string;setId:string;startedAt:string;completedAt:string|null;historyAvailable:number;correct:number;incorrect:number;skipped:number;durationMs:number}>()).results;
  const result=paged(rows,limit,row=>timeKey(row.startedAt,row.id));
  return {...result,items:result.items.map(({correct,incorrect,skipped,durationMs,historyAvailable,...row})=>({...row,historyAvailable:!!historyAvailable,summary:{correct,incorrect,skipped,durationMs}}))};
}
const entriesSql=`SELECT e.*,COALESCE(r.content_json,t.content_json) content_json,q.item_id,q.saved_ref_id,t.origin,t.explanation,COALESCE(t.tags_json,i.keywords,NULLIF(sr.personal_tags,'[]'),ss.source_tags,'[]') tags_json FROM practice_set_questions e
  JOIN practice_sets s ON s.id=e.set_id LEFT JOIN learning_questions q ON q.id=e.learning_question_id AND q.user_id=s.user_id
  LEFT JOIN learning_question_revisions r ON r.id=e.revision_id AND r.learning_question_id=q.id
  LEFT JOIN text_practice_questions t ON t.id=e.text_question_id AND t.user_id=s.user_id
  LEFT JOIN items i ON i.id=q.item_id AND i.user_id=s.user_id LEFT JOIN saved_refs sr ON sr.id=q.saved_ref_id AND sr.user_id=s.user_id
  LEFT JOIN saved_snapshots ss ON ss.id=sr.current_snapshot_id AND ss.saved_ref_id=sr.id WHERE s.user_id=? AND s.id=?`;
export async function getPracticeSet(db:D1Database,uid:string,id:string,entryId?:string):Promise<PracticeSet> {
  const row=await setRow(db,uid,id);
  const entries=(await db.prepare(entriesSql+(entryId?' AND e.id=?':'')+' ORDER BY e.position').bind(uid,id,...(entryId?[entryId]:[])).all<EntryRow>()).results;
  if(entryId&&!entries.length)missing('找不到此題');
  return {...presentSet(row),questions:entries.map(e=>({id:e.id,questionId:e.text_question_id?`text:${e.text_question_id}`:e.learning_question_id!,revisionId:e.revision_id,
    origin:e.text_question_id?e.origin!:e.item_id?'owned':'saved',content:JSON.parse(e.content_json),weaknessIds:JSON.parse(e.weakness_ids_json),tags:parseTags(e.tags_json),explanation:e.explanation||'',
    imageUrl:e.learning_question_id?`/api/practice/questions/${e.learning_question_id}/revisions/${e.revision_id}/image`:null}))};
}

export function practiceSheet(set:PracticeSet, revealed:boolean):PracticeSet {
  if (revealed) return set;
  return {...set, questions:set.questions.map(q=>({...q, content:{...q.content,correctAnswer:null}, tags:[], explanation:'', weaknessIds:[]}))};
}

export async function getRunSheet(db:D1Database,uid:string,setId:string,runId:string) {
  const history=await runState(db,uid,setId,runId);
  if(!history)return getPracticeSetDetail(db,uid,setId);
  return practiceSheet(await getPracticeSet(db,uid,setId),!!history.revealedAt);
}

export async function getPracticeSetDetail(db:D1Database,uid:string,setId:string,entryId?:string) {
  const set = await getPracticeSet(db,uid,setId,entryId);
  const hidden = await db.prepare(`SELECT 1 FROM practice_set_runs r JOIN practice_run_history h ON h.run_id=r.id
    WHERE r.user_id=? AND r.set_id=? AND h.revealed_at IS NULL LIMIT 1`).bind(uid,setId).first();
  return practiceSheet(set,!hidden);
}

export async function createPracticeSet(db:D1Database,uid:string,raw:unknown,by:string) {
  const v=object(raw),id=opId(v.id),subjectId=await subject(db,uid,v.subjectId),title=text(v.title,160,'title'),opts=settings(v.settings),now=new Date().toISOString();
  if(!Array.isArray(v.questions)||!v.questions.length||v.questions.length>100) invalid('題組須包含 1 至 100 道題');
  const normalized=v.questions.map(q=>{const item=object(q);return {questionId:text(item.questionId,200,'questionId'),weaknessIds:ids(item.weaknessIds??[],12)};});
  const hash=await digest({id,subjectId,title,opts,normalized});
  const present=await db.prepare('SELECT request_hash FROM practice_sets WHERE id=? AND user_id=?').bind(id,uid).first<{request_hash:string}>();
  if(present){if(present.request_hash!==hash) conflict('題組 id 已使用');return getPracticeSetDetail(db,uid,id);}
  const scope=await scopeTopics(db,uid,{subjectId}),entries:D1PreparedStatement[]=[];
  const allowed=await weaknessIdsAllowed(db,uid,subjectId,[...new Set(normalized.flatMap(q=>q.weaknessIds))]);if(!allowed) invalid('弱點 ID 不屬於本帳號或科目');
  const selected=[...new Set(normalized.map(q=>q.questionId))];
  const [originalResult,textResult]=await db.batch([
    db.prepare(`SELECT q.id,q.item_id,q.saved_ref_id,q.current_revision_id revisionId,COALESCE(i.topic_id,s.personal_topic_id) topicId
      FROM learning_questions q JOIN learning_question_revisions r ON r.id=q.current_revision_id AND r.learning_question_id=q.id
      LEFT JOIN items i ON i.id=q.item_id AND i.user_id=q.user_id LEFT JOIN saved_refs s ON s.id=q.saved_ref_id AND s.user_id=q.user_id
      WHERE q.user_id=? AND length(json_extract(r.content_json,'$.ocrText'))>0 AND
        (q.id IN (SELECT value FROM json_each(?)) OR q.item_id IN (SELECT substr(value,7) FROM json_each(?) WHERE value LIKE 'owned:%') OR q.saved_ref_id IN (SELECT substr(value,7) FROM json_each(?) WHERE value LIKE 'saved:%'))`)
      .bind(uid,JSON.stringify(selected),JSON.stringify(selected),JSON.stringify(selected)),
    db.prepare(`SELECT id,subject_id FROM text_practice_questions WHERE user_id=? AND id IN (SELECT substr(value,6) FROM json_each(?) WHERE value LIKE 'text:%')`).bind(uid,JSON.stringify(selected)),
  ]);
  const originals=new Map<string,{id:string;revisionId:string;topicId:string}>();
  for(const row of originalResult.results as {id:string;item_id:string|null;saved_ref_id:string|null;revisionId:string;topicId:string}[]){
    if(!scope.ids.includes(row.topicId))continue;
    originals.set(row.id,row);originals.set(row.item_id?`owned:${row.item_id}`:`saved:${row.saved_ref_id}`,row);
  }
  const texts=new Set((textResult.results as {id:string;subject_id:string}[]).filter(q=>q.subject_id===subjectId).map(q=>`text:${q.id}`));
  for(const [position,item] of normalized.entries()) {
    let learningId:string|null=null,revisionId:string|null=null,textId:string|null=null;
    if(item.questionId.startsWith('text:')){if(!texts.has(item.questionId))invalid('練習題不屬於此帳號或科目');textId=item.questionId.slice(5);}
    else{const q=originals.get(item.questionId);if(!q)invalid('原題需具備可用題文版本及相符科目');learningId=q.id;revisionId=q.revisionId;}
    entries.push(db.prepare(`INSERT INTO practice_set_questions(id,set_id,position,learning_question_id,revision_id,text_question_id,weakness_ids_json) VALUES(?,?,?,?,?,?,?)`)
      .bind(crypto.randomUUID(),id,position,learningId,revisionId,textId,JSON.stringify(item.weaknessIds)));
  }
  try {await db.batch([db.prepare(`INSERT INTO practice_sets(id,user_id,subject_id,title,settings_json,created_at,updated_at,request_hash,created_by) VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(id,uid,subjectId,title,JSON.stringify(opts),now,now,hash,by),...entries]);}
  catch {const winner=await db.prepare('SELECT request_hash FROM practice_sets WHERE id=? AND user_id=?').bind(id,uid).first<{request_hash:string}>();if(winner?.request_hash!==hash)conflict('題組已存在或題目已更新');}
  return getPracticeSet(db,uid,id);
}
export async function updatePracticeSet(db:D1Database,uid:string,id:string,raw:unknown) {
  const v=object(raw),row=await setRow(db,uid,id),version=integer(v.expectedVersion,1,Number.MAX_SAFE_INTEGER,'expectedVersion');
  const title=v.title===undefined?row.title:text(v.title,160,'title'),opts=v.settings===undefined?row.settings_json:JSON.stringify(settings(v.settings));
  const result=await db.prepare(`UPDATE practice_sets SET title=?,settings_json=?,version=version+1,updated_at=? WHERE id=? AND user_id=? AND version=?
    AND (?=settings_json OR NOT EXISTS(SELECT 1 FROM practice_set_runs WHERE set_id=?))`).bind(title,opts,new Date().toISOString(),id,uid,version,opts,id).run();
  if(!result.meta.changes)conflict('題組已更新，或已有作答而無法變更設定');return getPracticeSetDetail(db,uid,id);
}
export async function startPracticeSet(db:D1Database,uid:string,setId:string,raw:unknown,by:string, allowHistory=false) {
  const v=object(raw),id=opId(v.id),row=await setRow(db,uid,setId),history=allowHistory&&v.historyVersion===1;
  const hash=await digest(history?{setId,id,historyVersion:1}:{setId,id});
  const now=new Date().toISOString(), opts=JSON.parse(row.settings_json) as SetSettings;
  const writes=[db.prepare(`INSERT OR IGNORE INTO practice_set_runs(id,set_id,user_id,started_at,request_hash,created_by) VALUES(?,?,?,?,?,?)`).bind(id,row.id,uid,now,hash,by)];
  if(history) writes.push(db.prepare(`INSERT OR IGNORE INTO practice_run_history(run_id,deadline_at)
    SELECT id, CASE WHEN ? IS NULL THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%fZ',started_at,?) END
    FROM practice_set_runs WHERE id=? AND set_id=? AND user_id=? AND request_hash=?`)
    .bind(opts.timeLimitMinutes, `+${opts.timeLimitMinutes ?? 0} minutes`,id,setId,uid,hash));
  await db.batch(writes);
  const run=await db.prepare('SELECT id,set_id setId,started_at startedAt,completed_at completedAt,request_hash FROM practice_set_runs WHERE id=? AND user_id=? AND set_id=?').bind(id,uid,setId).first<{id:string;setId:string;startedAt:string;completedAt:string|null;request_hash:string}>();
  if(!run||run.request_hash!==hash)conflict('練習輪次 id 已使用');
  const {request_hash,...publicRun}=run;
  if(!history)return publicRun;
  const state=await getRunHistory(db,uid,setId,id);
  if(!state)conflict('無法建立作答歷程');
  return {...publicRun,history:publicHistory(state)};
}
export async function practiceRun(db:D1Database,uid:string,setId:string,runId:string) {
  const run=await db.prepare('SELECT id,set_id setId,started_at startedAt,completed_at completedAt FROM practice_set_runs WHERE id=? AND set_id=? AND user_id=?').bind(runId,setId,uid).first<{id:string;setId:string;startedAt:string;completedAt:string|null}>();
  if(!run)missing('找不到練習紀錄');
  const history=await getRunHistory(db,uid,setId,runId);
  const responses=await readSetResponses(db,uid,setId,runId);
  return {...run,historyAvailable:!!history,...(history?{history:publicHistory(history)}:{}),responses,summary:{correct:responses.filter(r=>r.result==='correct').length,incorrect:responses.filter(r=>r.result==='incorrect').length,skipped:responses.filter(r=>r.result==='skipped').length,durationMs:responses.reduce((sum,r)=>sum+Number(r.durationMs),0)}};
}

export async function readSetResponses(db:D1Database,uid:string,setId:string,runId:string,entryId?:string) {
  const rows=(await db.prepare(`SELECT r.id,r.entry_id entryId,r.answer_json,r.result,r.grading_method gradingMethod,r.duration_ms durationMs,r.revisits,r.answer_changes answerChanges,r.answered_at answeredAt,r.original_attempt_id originalAttemptId,
    e.weakness_ids_json,e.learning_question_id learningQuestionId,e.text_question_id textQuestionId
    FROM practice_set_responses r JOIN practice_set_questions e ON e.id=r.entry_id JOIN practice_set_runs p ON p.id=r.run_id AND p.set_id=e.set_id
    WHERE r.run_id=? AND e.set_id=? AND p.user_id=? ${entryId?'AND r.entry_id=?':''} ORDER BY e.position`).bind(runId,setId,uid,...(entryId?[entryId]:[])).all<{id:string;entryId:string;answer_json:string;result:'correct'|'incorrect'|'skipped';gradingMethod:'automatic'|'self'|null;durationMs:number;revisits:number;answerChanges:number;answeredAt:string;originalAttemptId:string|null;weakness_ids_json:string;learningQuestionId:string|null;textQuestionId:string|null}>()).results;
  return rows.map(({answer_json,weakness_ids_json,...r})=>({...r,answer:JSON.parse(String(answer_json)),weaknessIds:JSON.parse(String(weakness_ids_json))}));
}
export async function submitSetResponse(db:D1Database,uid:string,setId:string,raw:unknown,by:string) {
  const v=object(raw),id=opId(v.id),runId=opId(v.runId),entryId=opId(v.entryId),run=await practiceRun(db,uid,setId,runId);
  const existing=await db.prepare('SELECT request_hash FROM practice_set_responses WHERE id=? AND run_id=? AND entry_id=?').bind(id,runId,entryId).first<{request_hash:string}>();
  const hash=await digest(v);if(existing){if(existing.request_hash!==hash)conflict('作答 id 已使用');return run;}
  if(run.completedAt)conflict('本輪已完成');
  let official:OfficialAnswer|undefined;
  if(run.history){
    if(by!=='website')throw new ExternalApiError(403,'SESSION_REQUIRED','請在網站完成本輪核對');
    if(!run.history.revealedAt)conflict('需要先鎖定答案並進入核對');
    const history=await getRunHistory(db,uid,setId,runId);
    official=(JSON.parse(history?.officialJson||'{}') as Record<string,OfficialAnswer>)[entryId] ??
      {answer:null,durationMs:0,revisits:0,answerChanges:0,usedOriginalImage:false,answeredAt:null};
  }
  const entry=await db.prepare(entriesSql+' AND e.id=?').bind(uid,setId,entryId).first<EntryRow>();if(!entry)missing('題目不屬於此題組');
  const prior=run.responses.find(r=>r.entryId===entryId);if(prior)conflict('此題已提交');
  const duration=official?.durationMs??integer(v.durationMs??0,0,24*60*60*1000,'durationMs'),revisits=official?.revisits??integer(v.revisits??0,0,10000,'revisits'),changes=official?.answerChanges??integer(v.answerChanges??0,0,10000,'answerChanges');
  const answeredAt=official?(official.answeredAt??run.history?.lockedAt??run.startedAt):text(v.answeredAt,40,'answeredAt');if(!Number.isFinite(Date.parse(answeredAt)))invalid('answeredAt 格式不正確');
  let result:'correct'|'incorrect'|'skipped'='skipped',gradingMethod:'automatic'|'self'|null=null,answer:LearningAnswer=null,originalAttemptId:string|null=null;
  const content=JSON.parse(entry.content_json) as LearningContent;
  const auto=['single_choice','multiple_choice'].includes(content.questionType)&&content.correctAnswer?.kind==='choice';
  const skip=official?(auto?!official.answer:v.skipped===true):v.skipped===true;
  if(!skip){
    try {const graded=gradePractice(content,official?official.answer:v.answer as LearningAnswer,v.selfResult as string|undefined);({result,gradingMethod,answer}=graded);}catch(e){invalid((e as Error).message);}
    if(entry.learning_question_id){
      const original=await submitAttempt(db,uid,{id,questionId:entry.learning_question_id,revisionId:entry.revision_id!,sessionId:runId,sessionItemId:`${runId}-${entryId}`,answer,
        selfResult:gradingMethod==='self'?result:undefined,clientAnsweredAt:answeredAt,clientTimezone:typeof v.timezone==='string'?v.timezone:'UTC',usedOriginalImage:official?.usedOriginalImage??v.usedOriginalImage===true},by==='website'?undefined:by);
      result=original.result;gradingMethod=original.gradingMethod;originalAttemptId=original.id;
    }
  }
  if(skip&&official)answer=official.answer;
  const insert=await db.prepare(`INSERT OR IGNORE INTO practice_set_responses(id,run_id,entry_id,answer_json,result,grading_method,duration_ms,revisits,answer_changes,answered_at,request_hash,submitted_by,original_attempt_id)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM practice_set_runs WHERE id=? AND user_id=? AND completed_at IS NULL)`).bind(id,runId,entryId,JSON.stringify(answer),result,gradingMethod,duration,revisits,changes,new Date(Date.parse(answeredAt)).toISOString(),hash,by,originalAttemptId,runId,uid).run();
  if(!insert.meta.changes){const winner=await db.prepare('SELECT request_hash FROM practice_set_responses WHERE id=? AND run_id=? AND entry_id=?').bind(id,runId,entryId).first<{request_hash:string}>();if(winner?.request_hash!==hash)conflict('作答已提交或題組已完成');}
  return practiceRun(db,uid,setId,runId);
}
export async function completePracticeSet(db:D1Database,uid:string,setId:string,runId:string) {
  const run=await practiceRun(db,uid,setId,runId);if(run.completedAt)return run;
  if(run.history&&!run.history.revealedAt)conflict('需要先交卷並核對答案');
  const changed=await db.prepare(`UPDATE practice_set_runs SET completed_at=? WHERE id=? AND user_id=? AND set_id=? AND completed_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM practice_set_questions q WHERE q.set_id=? AND NOT EXISTS(SELECT 1 FROM practice_set_responses r WHERE r.run_id=? AND r.entry_id=q.id))`)
    .bind(new Date().toISOString(),runId,uid,setId,setId,runId).run();
  const result=await practiceRun(db,uid,setId,runId);
  if(!changed.meta.changes&&!result.completedAt)conflict('仍有題目未作答或略過');return result;
}

export async function comparePracticeRun(db:D1Database,uid:string,setId:string,runId:string) {
  const run=await db.prepare('SELECT started_at,completed_at FROM practice_set_runs WHERE id=? AND set_id=? AND user_id=?')
    .bind(runId,setId,uid).first<{started_at:string;completed_at:string|null}>();
  if(!run)missing('找不到練習紀錄');
  if(!run.completed_at)conflict('完成核對後可以比較');
  const previous=await db.prepare(`SELECT id FROM practice_set_runs WHERE user_id=? AND set_id=? AND (started_at,id)<(?,?) AND completed_at IS NOT NULL
    ORDER BY started_at DESC,id DESC LIMIT 1`).bind(uid,setId,run.started_at,runId).first<{id:string}>();
  if(!previous)return {previous:null};
  const record=await practiceRun(db,uid,setId,previous.id);
  return {previous:{id:record.id,completedAt:record.completedAt,summary:record.summary,responses:record.responses}};
}

export async function generatePracticeSet(env:Bindings,uid:string,raw:unknown,by:string) {
  const db=env.DB,v=object(raw),id=opId(v.id),subjectId=await subject(db,uid,v.subjectId),count=integer(v.count,1,10,'count');
  const title=text(v.title,160,'title'),difficulty=v.difficulty??'medium',instructions=text(v.instructions,2000,'instructions',true),opts=settings(v.settings);
  if(difficulty!=='easy'&&difficulty!=='medium'&&difficulty!=='hard')invalid('difficulty 格式不正確');
  const questionIds=ids(v.questionIds??[],10),weaknessIds=ids(v.weaknessIds??[],12),topicId=v.topicId==null?null:text(v.topicId,200,'topicId');
  const hash=await digest({id,subjectId,count,title,difficulty,instructions,opts,questionIds,weaknessIds,topicId});
  const existing=await db.prepare('SELECT request_hash FROM practice_sets WHERE id=? AND user_id=?').bind(id,uid).first<{request_hash:string}>();
  if(existing){if(existing.request_hash!==hash)conflict('題組 id 已使用');return getPracticeSetDetail(db,uid,id);}
  if(!env.GEMINI_API_KEY)throw new ExternalApiError(503,'AI_UNAVAILABLE','尚未設定出題模型');
  if(!env.UPLOAD_LIMITER||!(await env.UPLOAD_LIMITER.limit({key:`practice-generation:${uid}`})).success)throw new ExternalApiError(429,'RATE_LIMITED','出題過於頻繁');
  const scope=await scopeTopics(db,uid,{subjectId,...(topicId?{topicId}:{})}),catalog=await listWeaknesses(db,uid,subjectId);
  if(weaknessIds.some(id=>!catalog.some(w=>w.id===id)))invalid('弱點不屬於此科目或帳號');
  const examples:GenerationInput['examples']=[], inferredWeaknessIds=new Set<string>();
  for(const key of questionIds){const q=await personalDetail(db,uid,key);if(!q.topicId||!scope.ids.includes(q.topicId)||!q.content.ocrText)invalid('參考題不在選定範圍或沒有題文');
    for(const reason of q.personal.errorReasons)if(reason.weaknessId&&(reason.accepted===true||reason.origin==='user'))inferredWeaknessIds.add(reason.weaknessId);
    examples.push({id:q.id,content:{...q.content,ocrText:q.content.ocrText.slice(0,4000),options:q.content.options.map(o=>({...o,text:o.text.slice(0,500)}))},
      correctionSummary:q.personal.correctionSummary?.slice(0,1000),errorReasons:q.personal.errorReasons.map(r=>r.text.slice(0,200))});}
  const weaknesses=catalog.filter(w=>(weaknessIds.length?weaknessIds:[...inferredWeaknessIds]).includes(w.id)).slice(0,12);
  const root=await db.prepare('SELECT label FROM taxonomies WHERE id=?').bind(subjectId).first<{label:string}>();
  const output=await createAIService(env).generatePracticeQuestions({subject:root?.label||subjectId,unit:topicId?scope.labels[topicId]:undefined,count,difficulty,instructions,examples,weaknesses});
  if(!Array.isArray(output.questions)||output.questions.length!==count)throw new ExternalApiError(503,'INVALID_AI_OUTPUT','模型未產生完整題組，請重試');
  const now=new Date().toISOString(),statements=[db.prepare(`INSERT INTO practice_sets(id,user_id,subject_id,title,settings_json,created_at,updated_at,request_hash,created_by) VALUES(?,?,?,?,?,?,?,?,?)`)
    .bind(id,uid,subjectId,title,JSON.stringify(opts),now,now,hash,by)];
  const seen=new Set<string>();
  for(const [position,item] of output.questions.entries()) {
    const q=object(item),content=questionContent(q.content),selected=ids(q.weaknessIds??[],12);
    if(selected.some(key=>!weaknesses.some(w=>w.id===key)))throw new ExternalApiError(503,'INVALID_AI_OUTPUT','模型回傳無效弱點 ID');
    const canonical=content.ocrText!.trim().replace(/\s+/g,'');
    if(seen.has(canonical)||examples.some(example=>example.content.ocrText!.replace(/\s+/g,'')===canonical))throw new ExternalApiError(503,'INVALID_AI_OUTPUT','模型產生重複題目，請重試');
    seen.add(canonical);
    const choice=['single_choice','multiple_choice'].includes(content.questionType);
    if(choice&&(content.options.length<2||content.correctAnswer?.kind!=='choice'))throw new ExternalApiError(503,'INVALID_AI_OUTPUT','選擇題資料不完整');
    if(!choice&&(!['fill_blank','calculation'].includes(content.questionType)||content.options.length||content.correctAnswer?.kind!=='text'))throw new ExternalApiError(503,'INVALID_AI_OUTPUT','非選擇題資料不完整');
    if(typeof q.explanation!=='string'||!q.explanation.trim())throw new ExternalApiError(503,'INVALID_AI_OUTPUT','模型未提供可核對的解答說明');
    const sources=ids(q.sourceQuestionIds??[],10);if(sources.some(source=>!examples.some(example=>example.id===source)))throw new ExternalApiError(503,'INVALID_AI_OUTPUT','模型回傳無效原題 ID');
    const prepared=await prepareText(db,uid,{id:crypto.randomUUID(),subjectId,topicId,origin:'ai',content,tags:q.tags,explanation:q.explanation,source:'Redolve AI',model:output.model,sourceQuestionIds:sources},by,now);
    statements.push(prepared.statement,...prepared.sourceStatements,db.prepare('INSERT INTO practice_set_questions(id,set_id,position,text_question_id,weakness_ids_json) VALUES(?,?,?,?,?)')
      .bind(crypto.randomUUID(),id,position,prepared.id,JSON.stringify(selected)));
  }
  try{await db.batch(statements);}catch{const winner=await db.prepare('SELECT request_hash FROM practice_sets WHERE id=? AND user_id=?').bind(id,uid).first<{request_hash:string}>();if(winner?.request_hash!==hash)conflict('題組 id 已使用或建立失敗');}
  return getPracticeSet(db,uid,id);
}
