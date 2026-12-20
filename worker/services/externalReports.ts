import { analysisEvidence, analysisSnapshot, getAnalysis, validateInterpretation } from './personalAnalysis';
import { digest } from './practice';
import { conflict, ids, invalid, object, page, paged, personalDetail, text, timeCursor, timeKey } from './externalLearning';
import { subject } from './practiceSets';
import { weaknessIdsAllowed } from './weaknesses';

export async function listReports(db:D1Database,uid:string,query:Record<string,string>) {
  const {limit,cursor}=page(query);
  const before=timeCursor(cursor);
  const rows=(await db.prepare(`SELECT r.id,r.subject_id subjectId,r.created_at createdAt,r.status,r.days,r.model_version model,r.detail_expires_at detailExpiresAt,
    COALESCE(m.provider,'redolve') provider FROM analysis_reports r LEFT JOIN external_report_metadata m ON m.report_id=r.id
    WHERE r.user_id=? AND (r.created_at,r.id)<(?,?) AND (?='' OR r.subject_id=?) ORDER BY r.created_at DESC,r.id DESC LIMIT ?`)
    .bind(uid,...before,query.subjectId||'',query.subjectId||'',limit+1).all<{id:string;createdAt:string}>()).results;
  return paged(rows,limit,r=>timeKey(r.createdAt,r.id));
}
export async function readExternalReport(db:D1Database,uid:string,id:string) {
  const report=await getAnalysis(db,uid,id);
  const metadata=await db.prepare('SELECT provider,model,metadata_json FROM external_report_metadata WHERE report_id=?').bind(id).first<{provider:string;model:string;metadata_json:string}>();
  return {...report,source:metadata?{provider:metadata.provider,model:metadata.model,...JSON.parse(metadata.metadata_json)}:{provider:'redolve',model:report.model}};
}
export async function importReport(db:D1Database,uid:string,raw:unknown,by:string) {
  const v=object(raw),id=text(v.id,100,'id'),subjectId=await subject(db,uid,v.subjectId),days=Number(v.days??30);
  if(!/^[\w-]+$/.test(id)||![7,15,30,60,90].includes(days))invalid('id 或 days 格式不正確');
  const provider=text(v.provider,80,'provider'),model=text(v.model,160,'model'),timezone=text(v.timezone??'UTC',100,'timezone');
  const hash=await digest(v),previous=await db.prepare('SELECT input_hash FROM analysis_reports WHERE id=? AND user_id=?').bind(id,uid).first<{input_hash:string}>();
  if(previous){if(previous.input_hash!==`external:${hash}`)conflict('報告 id 已使用');return readExternalReport(db,uid,id);}
  if(!Array.isArray(v.findings)||v.findings.length>60)invalid('報告發現格式不正確');
  const requested=ids(v.questionIds??[],30);
  const versions=new Map<string,string>();
  if(v.questionVersions!==undefined){
    if(!Array.isArray(v.questionVersions)||v.questionVersions.length>30)invalid('questionVersions 格式不正確');
    for(const value of v.questionVersions){const row=object(value),key=text(row.questionId,200,'questionId');if(!requested.includes(key)||versions.has(key))invalid('questionVersions 必須引用 questionIds');versions.set(key,text(row.revisionId,200,'revisionId'));}
  }
  const analyzedAt=v.analyzedAt===undefined?null:text(v.analyzedAt,40,'analyzedAt');
  if(analyzedAt&&!Number.isFinite(Date.parse(analyzedAt)))invalid('analyzedAt 格式不正確');
  const snapshot=await analysisSnapshot(db,uid,{subjectId},days,timezone,undefined,false);
  const aliases=new Map<string,string>();
  for(const rawId of requested){const question=await personalDetail(db,uid,rawId),snapshotQuestion=snapshot.questions.find(q=>q.id===question.learningId&&q.prepared);if(!question.learningId||!snapshotQuestion)invalid('引用題目不屬於此科目或缺少可用版本');
    if(snapshotQuestion.revisionId!==question.revisionId||versions.has(rawId)&&versions.get(rawId)!==question.revisionId)conflict('引用題目已變更，請重新讀取及分析');
    aliases.set(rawId,question.learningId);aliases.set(question.learningId,question.learningId);}
  const evidence=await analysisEvidence(db,uid,snapshot,[...new Set(aliases.values())]);
  if(evidence.length!==new Set(aliases.values()).size)invalid('報告引用超過證據預算或題目內容已變更');
  const findings=v.findings.map(f=>{
    const row=object(f),mapIds=(value:unknown)=>ids(value??[],30).map(key=>{const mapped=aliases.get(key);if(!mapped)invalid('發現引用的題目未列於 questionIds');return mapped;});
    return {title:text(row.title,160,'title'),explanation:text(row.explanation,3000,'explanation'),kind:row.kind??'other',evidenceIds:mapIds(row.evidenceIds),metricIds:ids(row.metricIds??['subject'],50),
      practiceQuestionIds:row.practiceQuestionIds===undefined?undefined:mapIds(row.practiceQuestionIds),weaknessIds:ids(row.weaknessIds??[],30),suggestedAction:text(row.suggestedAction,1200,'suggestedAction',true)};
  });
  if(!await weaknessIdsAllowed(db,uid,subjectId,[...new Set(findings.flatMap(f=>f.weaknessIds))]))invalid('報告弱點不屬於此科目或帳號');
  let interpretation;
  try{interpretation=validateInterpretation({overview:text(v.overview,6000,'overview',true),findings},evidence,snapshot.stats);}catch(error){invalid((error as Error).message);}
  interpretation.findings=interpretation.findings.map((f,i)=>({...f,weaknessIds:findings[i].weaknessIds,suggestedAction:findings[i].suggestedAction}));
  const cutoff=snapshot.stats.cutoff,createdAt=new Date().toISOString(),expires=new Date(Date.now()+90*86400000).toISOString();
  const refs=snapshot.questions.map(q=>({key:q.itemId?`owned:${q.itemId}`:`saved:${q.savedRefId}`,item:q.itemId,saved:q.savedRefId,revision:q.revisionId}));
  try{await db.batch([
    db.prepare(`INSERT INTO analysis_reports(id,user_id,subject_id,topic_id,days,input_hash,status,stats_json,evidence_json,interpretation_json,model_version,prompt_version,created_at,detail_expires_at,lease_until)
      VALUES(?,?,?,NULL,?,?,'complete',?,?,?,?,?,?,?,?)`).bind(id,uid,subjectId,days,`external:${hash}`,JSON.stringify(snapshot.stats),JSON.stringify(evidence),JSON.stringify(interpretation),model,'external-v1',createdAt,expires,createdAt),
    db.prepare(`INSERT INTO analysis_report_questions(report_id,source_key,item_id,saved_ref_id,revision_id) SELECT ?,json_extract(value,'$.key'),json_extract(value,'$.item'),json_extract(value,'$.saved'),json_extract(value,'$.revision') FROM json_each(?)`).bind(id,JSON.stringify(refs)),
    db.prepare('INSERT INTO external_report_metadata(report_id,provider,model,key_prefix,metadata_json) VALUES(?,?,?,?,?)').bind(id,provider,model,by,JSON.stringify({dataFrom:snapshot.stats.from,dataCutoff:cutoff,analyzedAt:analyzedAt?new Date(analyzedAt).toISOString():createdAt,importedAt:createdAt}))
  ]);}catch{const winner=await db.prepare('SELECT input_hash FROM analysis_reports WHERE id=? AND user_id=?').bind(id,uid).first<{input_hash:string}>();if(winner?.input_hash!==`external:${hash}`)conflict('報告 id 已使用或題目資料已更新');}
  return readExternalReport(db,uid,id);
}
