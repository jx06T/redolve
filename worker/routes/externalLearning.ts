import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Bindings, Variables } from '../types';
import { authMiddleware, hashExternalApiKey } from '../middleware/auth';
import { LearningError, learningSource } from '../services/learningQuestions';
import { ExternalApiError, invalid, listAttempts, listPersonalQuestions, missing, object, personalDetail, questionRevisions, readInk, resolvePersonalRef, updatePersonalRecognition, updatePersonalMetadata, text } from '../services/externalLearning';
import { PracticeError, createPractice, submitAttempt, digest } from '../services/practice';
import { analysisOverview } from '../services/analysisOverview';
import { analysisSnapshot } from '../services/personalAnalysis';
import { weaknessTrends } from '../services/weaknessTrends';
import { createWeakness, listWeaknesses } from '../services/weaknesses';
import { authorizedImage } from '../services/authorizedImage';
import { correctionImage } from '../services/externalCorrectionImage';
import { externalEntry, externalHistory, practiceDraftSvg, runLinks, snapshotLinks } from '../services/externalPracticeHistory';
import { comparePracticeRun, completePracticeSet, createPracticeSet, createTextQuestion, generatePracticeSet, getPracticeSet, getPracticeSetDetail, getRunSheet, getTextQuestion, listPracticeSetRuns, listPracticeSets, listTextQuestions, practiceRun, practiceSheet, startPracticeSet, subject, submitSetResponse, updatePracticeSet } from '../services/practiceSets';
import { appendRunEvents, endRunExtension, getRunSnapshot, gradeRunExtension, listRunHistory, lockRunHistory, readRunEvents, readRunInk, revealedRunDetails, revealRunHistory, runReview, runSnapshots, saveRunSnapshot, startRunExtension } from '../services/practiceRunHistory';
import { importReport, listReports, readExternalReport } from '../services/externalReports';
import { AIProviderError } from '../services/ai/providerError';
import { externalOpenApi } from '../services/externalOpenApi';
import { uploadProblem } from './problems';
import { createStudyProgress, listStudyProgress, patchStudyProgress, stepStudyProgress } from './studyProgress';
import { beginCycleAnalysis } from '../services/analysisCycles';
import { analysisReportModel, createAIService } from '../services/ai';
import { runAnalysis } from '../services/analysisContext';
import { getAnalysis } from '../services/personalAnalysis';
import { aiResponse } from '../services/aiResponse';
import { previewLearningRecognition } from './learning';

type Env = { Bindings:Bindings; Variables:Variables };
type C = Context<Env>;
const uid=(c:C)=>c.get('userId');
const author=(c:C)=>c.get('externalKeyPrefix')||'website';
const body=async(c:C)=>object(await c.req.json().catch(()=>null));
const noBodyMethods=['GET','HEAD','OPTIONS'];
function onError(error:Error,c:C) {
  if(error instanceof ExternalApiError||error instanceof LearningError)return c.json({error:{code:error.code,message:error.message}},error.status);
  if(error instanceof PracticeError)return c.json({error:{code:'PRACTICE_ERROR',message:error.message}},error.status);
  if(error instanceof AIProviderError)return c.json({error:{code:error.code,message:error.message}},503);
  console.error('[ExternalLearning] Request failed',{name:error.name});
  return c.json({error:{code:'UNAVAILABLE',message:'學習服務暫時無法使用'}},503);
}
export const externalLearningRouter=new Hono<Env>();
externalLearningRouter.onError(onError);
externalLearningRouter.get('/openapi.json',c=>c.json(externalOpenApi));
externalLearningRouter.use('*',async(c,next)=>{
  c.header('X-Robots-Tag','noindex, nofollow');
  const header=c.req.header('Authorization')||'',token=/^Bearer (rda_[a-f0-9]{36})$/i.exec(header)?.[1];
  if(!token)return c.json({error:{code:'UNAUTHORIZED',message:'需要外部 AI API Key'}},401);
  if(!c.env.UPLOAD_LIMITER)return c.json({error:{code:'UNAVAILABLE',message:'速率限制尚未配置'}},503);
  if(!(await c.env.UPLOAD_LIMITER.limit({key:`external-auth:${c.req.header('CF-Connecting-IP')||'unknown'}`})).success){c.header('Retry-After','60');return c.json({error:{code:'RATE_LIMITED',message:'請稍後重試'}},429);}
  const prefix=token.slice(0,16);
  const row=await c.env.DB.prepare(`SELECT k.user_id,g.access,d.key_hash IS NOT NULL can_delete
    FROM api_keys k JOIN external_api_grants g ON g.key_hash=k.key_hash
    LEFT JOIN external_api_delete_grants d ON d.key_hash=g.key_hash
    WHERE k.key_hash=? AND k.key_prefix=?`).bind(await hashExternalApiKey(token),prefix).first<{user_id:string;access:'read'|'write';can_delete:number}>();
  if(row){
    if(!(await c.env.UPLOAD_LIMITER.limit({key:`external-user:${row.user_id}`})).success){c.header('Retry-After','60');return c.json({error:{code:'RATE_LIMITED',message:'請稍後重試'}},429);}
    if(row.access==='read'&&!noBodyMethods.includes(c.req.method))return c.json({error:{code:'READ_ONLY',message:'此金鑰只有唯讀權限'}},403);
    if(c.req.method==='DELETE'&&!row.can_delete)return c.json({error:{code:'DELETE_FORBIDDEN',message:'此金鑰未授予刪除權限'}},403);
    c.set('userId',row.user_id);c.set('externalKeyPrefix',prefix);return next();
  }
  return c.json({error:{code:'UNAUTHORIZED',message:'金鑰無效或已撤銷'}},401);
});
externalLearningRouter.post('/questions/upload',bodyLimit({maxSize:15*1024*1024,onError:c=>c.json({error:{code:'BODY_TOO_LARGE',message:'圖片上限 15 MB'}},413)}),uploadProblem);
externalLearningRouter.use('*',bodyLimit({maxSize:1_000_000,onError:c=>c.json({error:{code:'BODY_TOO_LARGE',message:'Request Body 超過限制'}},413)}));
externalLearningRouter.get('/me',c=>c.json({userId:uid(c),keyPrefix:author(c)}));
externalLearningRouter.get('/subjects',async c=>c.json(await analysisOverview(c.env.DB,uid(c),Number(c.req.query('days')||30))));
externalLearningRouter.get('/taxonomy',async c=>c.json({items:(await c.env.DB.prepare('SELECT id,parent_id parentId,label,level FROM taxonomies WHERE user_id IS NULL OR user_id=? ORDER BY level,id').bind(uid(c)).all()).results}));
externalLearningRouter.get('/subjects/:id/stats',async c=>c.json((await analysisSnapshot(c.env.DB,uid(c),{subjectId:c.req.param('id'),topicId:c.req.query('topicId')},Number(c.req.query('days')||30),c.req.query('timezone')||'UTC',undefined,false)).stats));
externalLearningRouter.get('/subjects/:id/weaknesses',async c=>{
  const subjectId=await subject(c.env.DB,uid(c),c.req.param('id')),snapshot=await analysisSnapshot(c.env.DB,uid(c),{subjectId},Number(c.req.query('days')||30),'UTC',undefined,false);
  const [catalog,trend,validation]=await Promise.all([listWeaknesses(c.env.DB,uid(c),subjectId),weaknessTrends(c.env.DB,uid(c),snapshot),
    c.env.DB.prepare(`SELECT w.value weaknessId,t.origin,COUNT(*) attempts,SUM(r.result='correct') correct,COUNT(DISTINCT t.id) distinctQuestions,SUM(r.grading_method='self') selfGraded
      FROM practice_sets s JOIN practice_set_runs run ON run.set_id=s.id AND run.user_id=s.user_id JOIN practice_set_responses r ON r.run_id=run.id
      JOIN practice_set_questions e ON e.id=r.entry_id AND e.set_id=s.id JOIN text_practice_questions t ON t.id=e.text_question_id AND t.user_id=s.user_id
      CROSS JOIN json_each(e.weakness_ids_json) w WHERE s.user_id=? AND s.subject_id=? AND r.result!='skipped' AND r.answered_at>=? AND r.answered_at<=? GROUP BY w.value,t.origin`)
      .bind(uid(c),subjectId,snapshot.stats.from,snapshot.stats.cutoff).all()]);
  return c.json({catalog,trends:trend.trends,transferPractice:validation.results});
});
externalLearningRouter.post('/subjects/:id/weaknesses',async c=>{
  const v=await body(c),subjectId=await subject(c.env.DB,uid(c),c.req.param('id'));
  const candidate=await createWeakness(c.env.DB,uid(c),subjectId,text(v.title,160,'title'),text(v.target,240,'target'));
  if(!candidate)invalid('無法建立弱點候選');return c.json({candidate,confirmed:false},201);
});
externalLearningRouter.get('/questions',async c=>c.json(await listPersonalQuestions(c.env.DB,uid(c),c.req.query())));
externalLearningRouter.post('/questions/batch-recognition',async c=>{
  const v=await body(c),operationId=c.req.header('Idempotency-Key')||v.id;
  if(typeof operationId!=='string'||!/^[\w-]{1,80}$/.test(operationId)||!Array.isArray(v.items)||v.items.length<1||v.items.length>20)invalid('批次需提供 Idempotency-Key 與 1 至 20 筆操作');
  const dryRun=v.dryRun===true,hash=await digest(v),user=uid(c);
  if(!dryRun){
    await c.env.DB.prepare('INSERT OR IGNORE INTO external_batch_operations(id,user_id,key_prefix,request_hash,created_at) VALUES(?,?,?,?,?)').bind(operationId,user,author(c),hash,new Date().toISOString()).run();
    const previous=await c.env.DB.prepare('SELECT request_hash FROM external_batch_operations WHERE id=? AND user_id=?').bind(operationId,user).first<{request_hash:string}>();
    if(previous?.request_hash!==hash)return c.json({error:{code:'CONFLICT',message:'相同 Idempotency-Key 不可變更批次內容'}},409);
  }
  const results=[];
  for(const [index,item] of v.items.entries()){
    try{const row=object(item);if(typeof row.questionId!=='string')invalid('缺少 questionId');const itemOperation=`batch-${await digest({user,operationId,index})}`;results.push({questionId:row.questionId,ok:true,result:await updatePersonalRecognition(c.env.DB,user,row.questionId,{...row,id:itemOperation,dryRun},author(c))});}
    catch(error){results.push({index,ok:false,error:{code:error instanceof ExternalApiError||error instanceof LearningError?error.code:'UNAVAILABLE',message:error instanceof ExternalApiError||error instanceof LearningError?error.message:'單題處理失敗，可重試'}});}
  }
  return c.json({dryRun,results});
});
externalLearningRouter.get('/questions/:id',async c=>c.json(c.req.param('id').startsWith('text:')?await getTextQuestion(c.env.DB,uid(c),c.req.param('id')):await personalDetail(c.env.DB,uid(c),c.req.param('id'))));
externalLearningRouter.patch('/questions/:id',async c=>c.json(await updatePersonalRecognition(c.env.DB,uid(c),c.req.param('id'),await body(c),author(c))));
externalLearningRouter.post('/questions/:id/recognize',async c=>previewLearningRecognition(c,await resolvePersonalRef(c.env.DB,uid(c),c.req.param('id'))));
externalLearningRouter.patch('/questions/:id/metadata',async c=>c.json(await updatePersonalMetadata(c.env.DB,uid(c),c.req.param('id'),await body(c),author(c),'metadata')));
externalLearningRouter.post('/questions/:id/notes',async c=>c.json(await updatePersonalMetadata(c.env.DB,uid(c),c.req.param('id'),await body(c),author(c),'append_note')));
externalLearningRouter.get('/questions/:id/revisions',async c=>c.json(await questionRevisions(c.env.DB,uid(c),c.req.param('id'),c.req.query())));
externalLearningRouter.get('/questions/:id/image',async c=>{
  const source=await learningSource(c.env.DB,uid(c),await resolvePersonalRef(c.env.DB,uid(c),c.req.param('id')));
  const response=await authorizedImage(c,source.storage_key);if(!response)missing('圖片不存在');return response;
});
externalLearningRouter.get('/questions/:id/revisions/:revisionId/image',async c=>{
  const row=await c.env.DB.prepare(`SELECT a.storage_key,a.mime_type FROM learning_questions q JOIN learning_question_revisions r ON r.learning_question_id=q.id
    JOIN learning_revision_asset_refs ra ON ra.revision_id=r.id JOIN assets a ON a.id=ra.asset_id AND a.state='ready' WHERE q.id=? AND q.user_id=? AND r.id=?`)
    .bind(c.req.param('id'),uid(c),c.req.param('revisionId')).first<{storage_key:string;mime_type:string}>();if(!row)missing('圖片版本不存在');
  const response=await authorizedImage(c,row.storage_key,row.mime_type);if(!response)missing('圖片不存在');return response;
});
externalLearningRouter.get('/questions/:id/ink',async c=>c.json({drawData:await readInk(c.env,uid(c),await resolvePersonalRef(c.env.DB,uid(c),c.req.param('id')))}));
externalLearningRouter.get('/questions/:id/correction-image',async c=>{
  const ref=await resolvePersonalRef(c.env.DB,uid(c),c.req.param('id')),source=await learningSource(c.env.DB,uid(c),ref),image=await c.env.STORAGE.get(source.storage_key);
  if(!image)missing('原圖不存在');if(image.size>10_000_000)return c.json({error:{code:'IMAGE_TOO_LARGE',message:'原圖過大，可分別讀取原圖及筆跡'}},413);
  return correctionImage(new Uint8Array(await image.arrayBuffer()),await readInk(c.env,uid(c),ref));
});
externalLearningRouter.get('/questions/:id/attempts',async c=>c.json(await listAttempts(c.env.DB,uid(c),{...c.req.query(),questionId:c.req.param('id')})));
externalLearningRouter.get('/attempts',async c=>c.json(await listAttempts(c.env.DB,uid(c),c.req.query())));
externalLearningRouter.post('/attempts',async c=>{
  const value=await body(c);if(value.supersedesAttemptId!==undefined)invalid('外部 API 只能追加作答紀錄');
  const q=await personalDetail(c.env.DB,uid(c),String(value.questionId||''));if(!q.learningId)invalid('題目沒有可用的學習版本');
  return c.json(await submitAttempt(c.env.DB,uid(c),{...value,questionId:q.learningId} as unknown as import('../../src/types/practice').AttemptInput,author(c)),201);
});
externalLearningRouter.get('/analysis/reports',async c=>c.json(await listReports(c.env.DB,uid(c),c.req.query())));
externalLearningRouter.get('/analysis/reports/:id',async c=>c.json(await readExternalReport(c.env.DB,uid(c),c.req.param('id'))));
externalLearningRouter.post('/analysis/reports',async c=>c.json(await importReport(c.env.DB,uid(c),await body(c),author(c)),201));
externalLearningRouter.post('/analysis/native-reports',async c=>{
  const v=await body(c);if(!c.env.GEMINI_API_KEY)return c.json({error:{code:'AI_UNAVAILABLE',message:'目前無法使用 AI'}},503);
  const work=await beginCycleAnalysis(c.env.DB,uid(c),{subjectId:String(v.subjectId||'')},typeof v.timezone==='string'?v.timezone:'UTC',analysisReportModel(c.env));
  return c.json(await getAnalysis(c.env.DB,uid(c),work.id),work.created?202:200);
});
externalLearningRouter.post('/analysis/native-reports/:id/run',async c=>{
  if(!c.env.GEMINI_API_KEY)return c.json({error:{code:'AI_UNAVAILABLE',message:'目前無法使用 AI'}},503);
  const id=c.req.param('id'),report=await getAnalysis(c.env.DB,uid(c),id);if(report.source)invalid('外部報告不需重新生成');
  if(!(await c.env.UPLOAD_LIMITER.limit({key:`analysis:${uid(c)}`})).success)return c.json({error:{code:'RATE_LIMITED',message:'產生分析過於頻繁'}},429);
  return aiResponse(c,()=>runAnalysis(c.env.DB,uid(c),id,createAIService(c.env)));
});
externalLearningRouter.get('/study-plans',async c=>c.json(await listStudyProgress(c.env.DB,uid(c))));
externalLearningRouter.post('/study-plans',createStudyProgress);
externalLearningRouter.patch('/study-plans/:id',patchStudyProgress);
externalLearningRouter.post('/study-plans/:id/step',stepStudyProgress);
externalLearningRouter.get('/text-questions',async c=>c.json(await listTextQuestions(c.env.DB,uid(c),c.req.query())));
externalLearningRouter.post('/text-questions',async c=>c.json(await createTextQuestion(c.env.DB,uid(c),await body(c),author(c)),201));
externalLearningRouter.get('/text-questions/:id',async c=>c.json(await getTextQuestion(c.env.DB,uid(c),c.req.param('id'))));
externalLearningRouter.post('/practice-sets/smart-select',async c=>{
  const v=await body(c),session=await createPractice(c.env.DB,uid(c),{subjectId:String(v.subjectId||''),topicId:typeof v.topicId==='string'?v.topicId:undefined},Number(v.count??5));
  if(!session.questions.length)invalid('沒有可使用的原題');
  return c.json(await createPracticeSet(c.env.DB,uid(c),{...v,questions:session.questions.map(q=>({questionId:q.id}))},author(c)),201);
});

function attachSetRoutes(router:Hono<Env>,external:boolean) {
  const present=(set:Awaited<ReturnType<typeof getPracticeSet>>)=>external?{...set,questions:set.questions.map(q=>({...q,imageUrl:q.imageUrl?.replace('/api/practice/questions/','/api/v1/questions/')||null}))}:set;
  router.get('/practice-sets',async c=>{
    const sets=await listPracticeSets(c.env.DB,uid(c),c.req.query());
    return c.json(external?{...sets,items:sets.items.map(set=>({...set,runsUrl:'/api/v1/practice-sets/'+encodeURIComponent(set.id)+'/runs'}))}:sets);
  });
  router.post('/practice-sets',async c=>c.json(present(await createPracticeSet(c.env.DB,uid(c),await body(c),author(c))),201));
  router.post('/practice-sets/generate',async c=>{
    const set=await generatePracticeSet(c.env,uid(c),await body(c),author(c));
    return c.json(present(practiceSheet(set,external)),201);
  });
  router.get('/practice-sets/:id',async c=>c.json(present(await getPracticeSetDetail(c.env.DB,uid(c),c.req.param('id')))));
  router.patch('/practice-sets/:id',async c=>c.json(present(await updatePracticeSet(c.env.DB,uid(c),c.req.param('id'),await body(c)))));
  router.get('/practice-sets/:id/runs',async c=>{
    const runs=await listPracticeSetRuns(c.env.DB,uid(c),c.req.param('id'),c.req.query());
    return c.json(external?{...runs,items:runs.items.map(run=>({...run,links:runLinks(run.setId,run.id,run.historyAvailable)}))}:runs);
  });
  router.post('/practice-sets/:id/runs',async c=>c.json(await startPracticeSet(c.env.DB,uid(c),c.req.param('id'),await body(c),author(c),!external),201));
  router.get('/practice-sets/:id/runs/:runId',async c=>{
    const run=await practiceRun(c.env.DB,uid(c),c.req.param('id'),c.req.param('runId'));
    return c.json(external?{...run,links:runLinks(run.setId,run.id,run.historyAvailable)}:run);
  });
  router.post('/practice-sets/:id/runs/:runId/complete',async c=>c.json(await completePracticeSet(c.env.DB,uid(c),c.req.param('id'),c.req.param('runId'))));
  router.post('/practice-sets/:id/attempts',async c=>c.json(await submitSetResponse(c.env.DB,uid(c),c.req.param('id'),await body(c),author(c))));
}
const journal = '/practice-sets/:id/runs/:runId';
const journalEntry=journal+'/entries/:entryId';
const historyArgs = (c:C) => [c.env.DB, uid(c), c.req.param('id')!, c.req.param('runId')!] as const;
const entryArgs = (c:C) => [...historyArgs(c), c.req.param('entryId')!] as const;
externalLearningRouter.use(journal+'/*',async(c,next)=>{c.header('Cache-Control','private, no-store');await next();});
attachSetRoutes(externalLearningRouter,true);

// This is a GET-only allowlist. Phase changes, grading and journal edits stay session-only.
externalLearningRouter.get(journal+'/history',async c=>c.json(await externalHistory(...historyArgs(c),c.req.query())));
externalLearningRouter.get(journal+'/sheet',async c=>{
  const sheet=await getRunSheet(...historyArgs(c));
  return c.json({...sheet,questions:sheet.questions.map(q=>({...q,imageUrl:q.imageUrl?.replace('/api/practice/questions/','/api/v1/questions/')??null}))});
});
externalLearningRouter.get(journal+'/phase-details',async c=>c.json(await revealedRunDetails(...historyArgs(c))));
externalLearningRouter.get(journal+'/comparison',async c=>c.json(await comparePracticeRun(...historyArgs(c))));
externalLearningRouter.get(journal+'/events',async c=>c.json(await readRunEvents(...historyArgs(c),c.req.query('entryId'),c.req.query())));
externalLearningRouter.get(journalEntry,async c=>c.json(await externalEntry(...entryArgs(c))));
externalLearningRouter.get(journalEntry+'/events',async c=>c.json(await readRunEvents(...entryArgs(c),c.req.query())));
externalLearningRouter.get(journalEntry+'/snapshots',async c=>{
  const args=entryArgs(c);
  const page=await runSnapshots(...args,c.req.query());
  return c.json({...page,items:page.items.map(s=>snapshotLinks(args[2],args[3],args[4],s))});
});
const externalSnapshot=journalEntry+'/snapshots/:snapshotId';
externalLearningRouter.get(externalSnapshot,async c=>{
  const args=entryArgs(c);
  const snapshot=await getRunSnapshot(...args,c.req.param('snapshotId')!,c.req.query());
  return c.json(snapshotLinks(args[2],args[3],args[4],snapshot));
});
externalLearningRouter.get(externalSnapshot+'/image',async c=>{
  const args=entryArgs(c);
  const snapshot=await getRunSnapshot(...args,c.req.param('snapshotId')!,c.req.query());
  if(!snapshot.digest)missing('這份快照是空白草稿');
  return practiceDraftSvg(await readRunInk(...args,snapshot.digest));
});
externalLearningRouter.get(journalEntry+'/assets/:assetId',async c=>{
  const digest=c.req.param('assetId')!;
  const raw=await readRunInk(...entryArgs(c),digest);
  // Revalidate only after verifying the account, set, run, entry and retained reference.
  const tag='"'+digest+'"';
  c.header('ETag',tag);
  if(c.req.header('If-None-Match')?.split(',').some(part=>part.trim().replace(/^W\//,'')===tag||part.trim()==='*'))return c.body(null,304);
  return c.body(raw,200,{'Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff'});
});
for(const path of [journal+'/review',journalEntry+'/review']){
  externalLearningRouter.get(path,async c=>{
    const review=(await runReview(...historyArgs(c),c.req.param('entryId')))!;
    return c.json(review,200,{ETag:`"${review.version}"`});
  });
}

// The same exercise service is available from the signed-in application. Neither external nor legacy keys enter here.
export const practiceSetAppRouter=new Hono<Env>();
practiceSetAppRouter.onError(onError);
practiceSetAppRouter.use('*',authMiddleware);
practiceSetAppRouter.use('*',async(c,next)=>{
  if(c.req.header('Authorization')?.startsWith('Bearer rdv_'))return c.json({error:{code:'SESSION_REQUIRED',message:'請登入網站'}},403);
  await next();
});
practiceSetAppRouter.use('*',bodyLimit({maxSize:1_000_000,onError:c=>c.json({error:{code:'BODY_TOO_LARGE',message:'Request Body 超過限制'}},413)}));
attachSetRoutes(practiceSetAppRouter,false);

practiceSetAppRouter.use(journal+'/*',async(c,next)=>{ c.header('Cache-Control','private, no-store'); await next(); });
practiceSetAppRouter.get(journal+'/sheet',async c=>c.json(await getRunSheet(...historyArgs(c))));
practiceSetAppRouter.get(journal+'/history',async c=>c.json(await listRunHistory(...historyArgs(c),c.req.query())));
practiceSetAppRouter.get(journal+'/phase-details',async c=>c.json(await revealedRunDetails(...historyArgs(c))));
practiceSetAppRouter.get(journal+'/comparison',async c=>c.json(await comparePracticeRun(...historyArgs(c))));
practiceSetAppRouter.post(journal+'/phase-transitions',async c=>{
  const data=await body(c);
  if(data.action==='lock')return c.json(await lockRunHistory(...historyArgs(c),data));
  if(data.action==='startExtension')return c.json(await startRunExtension(...historyArgs(c)));
  if(data.action==='endExtension')return c.json(await endRunExtension(...historyArgs(c),data));
  if(data.action!=='reveal')invalid('未知的作答階段');
  await revealRunHistory(...historyArgs(c));
  return c.json(await getRunSheet(...historyArgs(c)));
});
practiceSetAppRouter.post(journal+'/events',async c=>c.json(await appendRunEvents(...historyArgs(c),await body(c))));
practiceSetAppRouter.get(journal+'/events',async c=>{
  return c.json(await readRunEvents(...historyArgs(c),c.req.query('entryId'),c.req.query()));
});
practiceSetAppRouter.put(journalEntry+'/extension-grade',async c=>
  c.json(await gradeRunExtension(...historyArgs(c),c.req.param('entryId')!,await body(c))));
practiceSetAppRouter.get(journalEntry+'/snapshots',async c=>c.json(await runSnapshots(...historyArgs(c),c.req.param('entryId')!,c.req.query())));
practiceSetAppRouter.put(journalEntry+'/snapshots/:snapshotId',async c=>c.json(await saveRunSnapshot(...historyArgs(c),c.req.param('entryId')!,c.req.param('snapshotId')!,await body(c))));
practiceSetAppRouter.get(journalEntry+'/assets/:assetId',async c=>{
  const ink=await readRunInk(...historyArgs(c),c.req.param('entryId')!,c.req.param('assetId')!);
  return c.body(ink,200,{'Content-Type':'application/json; charset=utf-8'});
});
for(const path of [journal+'/review', journalEntry+'/review']){
  practiceSetAppRouter.get(path,async c=>{
    const review=(await runReview(...historyArgs(c),c.req.param('entryId')))!;
    return c.json(review,200,{ETag:`"${review.version}"`});
  });
  practiceSetAppRouter.on(['PUT','DELETE'],path,async c=>{
    const match=c.req.header('If-Match'), first=c.req.header('If-None-Match');
    const version=first==='*'&&!match&&c.req.method==='PUT'?0:!first&&match&&/^"[1-9]\d*"$/.test(match)?Number(match.slice(1,-1)):null;
    if(version===null)return c.json({error:{code:'PRECONDITION_REQUIRED', message:'請提供檢討版本'}},428);
    const removing=c.req.method==='DELETE', data=removing?{}:await body(c);
    const reflection=removing?null:text(data.reflection,16_000,'reflection',true);
    const cause=removing?null:data.cause===undefined?undefined:text(data.cause,2000,'cause',true);
    if(!removing&&!reflection&&!cause)invalid('請輸入檢討或卡住的原因');
    const review=await runReview(...historyArgs(c),c.req.param('entryId'),{version,reflection,cause});
    if(!review)return c.json({error:{code:'STALE_REVIEW', message:'檢討已有新版本，請比對後重試'}},412);
    return c.json(review,200,{ETag:`"${review.version}"`});
  });
}
