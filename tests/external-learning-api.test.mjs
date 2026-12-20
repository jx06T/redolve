import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { Miniflare, Response as MFResponse } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { sign } from 'hono/jwt';
import { practiceSchemaStatus } from '../scripts/practice-schema.mjs';

const {outputFiles}=await build({entryPoints:['worker/index.ts'],bundle:true,format:'esm',platform:'browser',target:'es2022',write:false,logLevel:'silent'});
const content={ocrText:'求 2+3 的值。',questionType:'single_choice',options:[{id:'A',label:'A',text:'5'},{id:'B',label:'B',text:'6'}],correctAnswer:{kind:'choice',optionIds:['A']}};
const generated={content:{...content,ocrText:'已知 x=3，求 2x-1。'},tags:['代數'],explanation:'2×3−1=5',weaknessIds:[],sourceQuestionIds:['owned:a']};
const fixturePng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XJewAAAAASUVORK5CYII=','base64');

test('external study API uses scoped keys, personal revisions, durable mixed practice and imported reports',async()=>{
  const mf=new Miniflare({modules:true,script:outputFiles[0].text,compatibilityDate:'2025-04-01',compatibilityFlags:['nodejs_compat'],
    d1Databases:['DB'],r2Buckets:['STORAGE'],kvNamespaces:['KV'],ratelimits:{UPLOAD_LIMITER:{namespace_id:'94272502',simple:{limit:60,period:60}}},
    bindings:{JWT_SECRET:'test-external-only',GEMINI_API_KEY:'fictional-test-key',LEARNING_ENABLED:'true',PRACTICE_ENABLED:'true',ANALYSIS_ENABLED:'true'},
    outboundService:async req=>{assert.match(req.url,/generativelanguage.googleapis.com/);return MFResponse.json({candidates:[{content:{parts:[{text:JSON.stringify({questions:[generated]})}]}}]});}});
  try {
    const db=await mf.getD1Database('DB'),storage=await mf.getR2Bucket('STORAGE');
    const sql=async source=>{for(const statement of unstable_splitSqlQuery(source.replace(/^\s*--[^\r\n]*$/gm,'')))await db.exec(statement.replace(/\r?\n/g,' '));};
    await sql(await readFile('worker/schema.sql','utf8'));
    const master=await db.prepare('SELECT name,sql FROM sqlite_master').all();
    assert.deepEqual(practiceSchemaStatus(()=>[master],'worker/migrations/0023_external_learning_api.sql').missing,[]);
    await sql(`INSERT INTO users(id,email) VALUES('alice','a@test'),('bob','b@test');
      INSERT INTO taxonomies(id,label,level) VALUES('math','數學',0);
      INSERT INTO taxonomies(id,parent_id,label,level) VALUES('unit','math','代數',1);
      INSERT INTO assets(id,storage_key,mime_type) VALUES('image','test-image','image/png');
      INSERT INTO items(id,user_id,image_url,status,topic_id,typed_notes,keywords) VALUES('a','alice','image','resolved','unit','本人筆記','["代數"]'),('b','alice','image','unsolved','unit','','[]'),('foreign','bob','image','resolved','unit','機密筆記','[]');
      INSERT INTO collections(id,owner_id,title,public_name,visibility,lifecycle) VALUES('co','bob','集合','作者','public','active');
      INSERT INTO collection_items(id,collection_id,source_item_id,contributor_id,origin_item_key) VALUES('entry','co','foreign','bob','foreign');
      INSERT INTO saved_refs(id,user_id,entry_id,personal_topic_id,classification_state,status) VALUES('saved','alice','entry','unit','manual','resolved');
      INSERT INTO saved_snapshots(id,saved_ref_id,image_asset_id,source_title,collection_title,provider_public_name,source_text,source_content_seq,source_shared_seq) VALUES('snapshot','saved','image','保留題目','集合','作者','保留題文',1,0);
      UPDATE saved_refs SET current_snapshot_id='snapshot' WHERE id='saved';
      INSERT INTO personal_workspaces(id,user_id,saved_ref_id,typed_notes) VALUES('workspace','alice','saved','本人存入筆記');`);
    await storage.put('test-image',fixturePng,{httpMetadata:{contentType:'image/png'}});
    const expires=Math.floor(Date.now()/1000)+3600;
    for(const user of ['alice','bob'])await db.prepare('INSERT INTO auth_sessions(id,user_id,expires_at) VALUES(?,?,?)').bind(user,user,expires).run();
    const session=await sign({sub:'alice',sid:'alice',exp:expires},'test-external-only'),bobSession=await sign({sub:'bob',sid:'bob',exp:expires},'test-external-only');
    async function call(path,token,method='GET',body){const headers={};if(token)headers.Authorization=`Bearer ${token}`;if(body!==undefined)headers['Content-Type']='application/json';return mf.dispatchFetch('http://localhost'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});}
    async function json(path,token,method='GET',body,status=200){const response=await call(path,token,method,body);const result=await response.json();assert.equal(response.status,status,`${method} ${path}: ${JSON.stringify(result)}`);return result;}
    const key=async(access,token=session)=>(await json('/api/keys',token,'POST',{description:access,access})).key;
    const reader=await key('read'),writer=await key('write'),other=await key('write',bobSession),legacy=await key('shortcut');
    const v='/api/v1';
    assert.match(reader,/^rda_/);assert.match(legacy,/^rdv_/);
    const spec=await json(v+'/openapi.json',null);assert.equal(spec.openapi,'3.1.0');assert.ok(spec.paths['/practice-sets/generate']);
    await json(v+'/questions',null,'GET',undefined,401);await json(v+'/questions',legacy,'GET',undefined,401);
    await json('/api/keys',reader,'GET',undefined,401);await json('/api/keys',legacy,'GET',undefined,403);
    const page=await json(v+'/questions?limit=1',reader);assert.equal(page.items.length,1);assert.equal(page.hasMore,true);
    const remaining=await json(v+'/questions?limit=10&cursor='+encodeURIComponent(page.nextCursor),reader);assert.equal(remaining.items.length,2);
    assert.ok([...page.items,...remaining.items].every(q=>q.id!=='owned:foreign'));
    await json(v+'/questions/owned:foreign',reader,'GET',undefined,404);
    const before=await json(v+'/questions/owned:a',reader);assert.equal(before.notes,'本人筆記');
    const saved=await json(v+'/questions/saved:saved',reader);assert.equal(saved.notes,'本人存入筆記');assert.equal(saved.content.ocrText,'保留題文');
    let response=await call(v+'/questions/owned:a/image',reader);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),fixturePng);
    await db.prepare('UPDATE items SET draw_data=? WHERE id=?').bind(JSON.stringify({baseWidth:800,calcSpaceHeight:100,strokes:[{color:'#ff0000',width:2,points:[[5,5,.5],[10,10,.5]]}],eraserMasks:[]}),'a').run();
    response=await call(v+'/questions/owned:a/correction-image',reader);assert.equal(response.status,200);assert.match(await response.text(),/data:image\/png;base64,.*<path/s);
    const change={id:'edit-a',expectedRowVersion:before.rowVersion,expectedSourceVersion:before.sourceVersion,content,errorReasons:['符號錯誤']};
    await json(v+'/questions/owned:a',reader,'PATCH',change,403);
    const edited=await json(v+'/questions/owned:a',writer,'PATCH',change);assert.equal(edited.status,'updated');
    assert.equal((await json(v+'/questions/owned:a',writer,'PATCH',change)).revisionId,edited.revisionId);
    const ready=await json(v+'/questions/owned:a',reader);assert.equal(ready.content.ocrText,content.ocrText);assert.equal(ready.confirmationStatus,'ai');
    await db.prepare("UPDATE learning_questions SET confirmation_status='confirmed' WHERE id=?").bind(ready.learningId).run();
    const suggestion=await json(v+'/questions/owned:a',writer,'PATCH',{id:'suggest-a',expectedRowVersion:ready.rowVersion,expectedSourceVersion:ready.sourceVersion,content:{ocrText:'建議修正'}});
    assert.equal(suggestion.status,'suggested');const confirmed=await json(v+'/questions/owned:a',reader);assert.equal(confirmed.content.ocrText,content.ocrText);assert.equal(confirmed.correction.data.content.ocrText,'建議修正');
    const batchData={id:'batch-a',dryRun:true,items:[{questionId:'owned:a',expectedRowVersion:confirmed.rowVersion,expectedSourceVersion:confirmed.sourceVersion,content:{ocrText:'批次候選'}}]};
    const preview=await json(v+'/questions/batch-recognition',writer,'POST',batchData);assert.equal(preview.results[0].result.status,'preview');
    const batch={...batchData,dryRun:false};const applied=await json(v+'/questions/batch-recognition',writer,'POST',batch);assert.equal(applied.results[0].result.status,'suggested');
    assert.equal((await json(v+'/questions/batch-recognition',writer,'POST',batch)).results[0].result.suggestionId,applied.results[0].result.suggestionId);
    await json(v+'/questions/batch-recognition',writer,'POST',{...batch,items:[{...batch.items[0],content:{ocrText:'不同內容'}}]},409);
    const metadata={id:'meta-a',expectedMetadataVersion:confirmed.metadataVersion,tags:['新標籤'],starred:true};
    await json(v+'/questions/owned:a/metadata',writer,'PATCH',metadata);
    await json(v+'/questions/owned:a/metadata',writer,'PATCH',metadata);
    const noted=await json(v+'/questions/owned:a/notes',writer,'POST',{id:'note-a',expectedNotesVersion:confirmed.notesVersion,text:'補充筆記'});assert.equal(noted.status,'updated');
    const updated=await json(v+'/questions/owned:a',reader);assert.match(updated.notes,/本人筆記[\s\S]*外部 AI 補充[\s\S]*補充筆記/);assert.deepEqual(updated.tags,['新標籤']);
    const stats=await json(v+'/subjects/math/stats',reader);assert.equal(stats.questions,3);
    const textInput={id:'external-q',subjectId:'math',origin:'external',content,tags:['代數'],explanation:'2+3=5'};
    const external=await json(v+'/text-questions',writer,'POST',textInput,201);assert.equal(external.id,'text:external-q');
    await json(v+'/text-questions',writer,'POST',textInput,201);await json(v+'/text-questions/external-q',other,'GET',undefined,404);
    const set=await json(v+'/practice-sets',writer,'POST',{id:'mixed-set',subjectId:'math',title:'數學混合練習',questions:[{questionId:updated.id},{questionId:external.id}],settings:{timeLimitMinutes:30}},201);
    assert.equal(set.questions.length,2);assert.equal(set.questions[0].revisionId,updated.revisionId);assert.match(set.questions[0].imageUrl,/\/api\/v1\/questions/);
    await json(v+'/practice-sets/mixed-set',other,'GET',undefined,404);
    const run=await json(v+'/practice-sets/mixed-set/runs',writer,'POST',{id:'run-1'},201);
    const at=new Date().toISOString();
    for(const [index,entry] of set.questions.entries()){
      const attempt={id:`attempt-${index}`,runId:run.id,entryId:entry.id,answer:{kind:'choice',optionIds:['A']},durationMs:1500,revisits:1,answerChanges:2,answeredAt:at};
      await json(v+'/practice-sets/mixed-set/attempts',writer,'POST',attempt);await json(v+'/practice-sets/mixed-set/attempts',writer,'POST',attempt);
    }
    const completed=await json(v+'/practice-sets/mixed-set/runs/run-1/complete',writer,'POST');assert.equal(completed.summary.correct,2);
    await json(v+'/practice-sets/mixed-set/runs',writer,'POST',{id:'run-2'},201);
    const runPage=await json(v+'/practice-sets/mixed-set/runs?limit=1',reader);
    assert.equal(runPage.items.length,1);assert.equal(runPage.items[0].id,'run-2');assert.equal(runPage.items[0].completedAt,null);assert.equal(runPage.items[0].summary.correct,0);assert.ok(runPage.nextCursor);
    const oldRuns=await json(v+'/practice-sets/mixed-set/runs?limit=1&cursor='+encodeURIComponent(runPage.nextCursor),reader);
    assert.equal(oldRuns.items[0].id,'run-1');assert.equal(oldRuns.items[0].summary.correct,2);assert.equal(oldRuns.items[0].summary.durationMs,3000);assert.equal(oldRuns.nextCursor,null);
    await json(v+'/practice-sets/mixed-set/runs',other,'GET',undefined,404);
    const attempts=await json(v+'/attempts',reader);assert.equal(attempts.items.length,1);assert.equal((await json(v+'/subjects/math/stats',reader)).questions,3);
    const reportInput={id:'external-report',subjectId:'math',provider:'ChatGPT',model:'external-model',days:30,overview:'學習摘要',questionIds:[updated.id],questionVersions:[{questionId:updated.id,revisionId:updated.revisionId}],findings:[{kind:'error_pattern',title:'符號錯誤',explanation:'可檢查符號',evidenceIds:[updated.id],metricIds:['subject'],suggestedAction:'重作'}]};
    await json(v+'/analysis/reports',writer,'POST',{...reportInput,id:'bad-version-report',questionVersions:[{questionId:updated.id,revisionId:'stale'}]},409);
    const report=await json(v+'/analysis/reports',writer,'POST',reportInput,201);assert.equal(report.status,'complete');assert.equal(report.evidence[0].id,updated.learningId);assert.equal(report.source.provider,'ChatGPT');
    await json(v+'/analysis/reports',writer,'POST',reportInput,201);await json(v+'/analysis/reports/external-report',other,'GET',undefined,404);
    const aiSet=await json(v+'/practice-sets/generate',writer,'POST',{id:'ai-set',subjectId:'math',title:'AI 練習',count:1,questionIds:[updated.id]},201);assert.equal(aiSet.questions[0].origin,'ai');
    const generatedDetail=await json(v+'/questions/'+encodeURIComponent(aiSet.questions[0].questionId),reader);assert.equal(generatedDetail.sourceQuestions[0].questionId,updated.learningId);
    assert.equal((await json(v+'/subjects/math/stats',reader)).questions,3);
    const websiteSet=await json('/api/study-sets/practice-sets/ai-set',session);assert.equal(websiteSet.id,'ai-set');
    const planId=crypto.randomUUID(),plan=await json(v+'/study-plans',writer,'POST',{id:planId,name:'讀書計畫',unit:'題',target_count:10});assert.equal(plan.plan.target_count,10);
    await json(v+'/study-plans/'+planId+'/step',writer,'POST',{operation_id:crypto.randomUUID(),delta:1});
    assert.equal((await json(v+'/study-plans',reader)).plans[0].completed_count,1);
    // The external upload shares the ordinary upload implementation and never publishes to a collection.
    const form=()=>{const value=new FormData();value.set('id','upload-image-1');value.set('file',new Blob([fixturePng],{type:'image/png'}),'test.png');value.set('topic_id','unit');return value;};
    const upload=async(token)=>{const encoded=new Request('http://localhost',{method:'POST',body:form()});return mf.dispatchFetch('http://localhost'+v+'/questions/upload',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':encoded.headers.get('Content-Type')},body:await encoded.arrayBuffer()});};
    assert.equal((await upload(reader)).status,403);
    const firstUpload=await upload(writer);const uploaded=await firstUpload.json();assert.equal(firstUpload.status,200,JSON.stringify(uploaded));assert.ok(uploaded.questionId.startsWith('owned:'));
    const repeatedUpload=await upload(writer);assert.equal((await repeatedUpload.json()).id,uploaded.id);
    assert.equal((await db.prepare('SELECT COUNT(*) n FROM collection_items WHERE source_item_id=?').bind(uploaded.id).first()).n,0);
    const prefix=reader.slice(0,16);await json('/api/keys/'+prefix,session,'DELETE');await json(v+'/questions',reader,'GET',undefined,401);
  }finally{await mf.dispose();}
});
