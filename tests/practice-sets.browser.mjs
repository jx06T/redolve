// Run against a local production preview at port 4183.
import { chromium } from '../.wrangler/qa/python/playwright/driver/package/index.mjs';
import assert from 'node:assert/strict';
const browser=await chromium.launch({headless:true,channel:'msedge'});
try {
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  const submissions=[],keyRequests=[],errors=[];
  let list=[],set,run,completed;
  let journalMode=false,lockedEntries,extendedEntries;
  const snapshots=new Map(),events=new Map();
  const question={id:'entry1',questionId:'text:q1',revisionId:null,origin:'ai',weaknessIds:[],tags:['代數'],explanation:'計算結果為五。',imageUrl:null,
    content:{ocrText:'計算 2+3',questionType:'single_choice',options:[{id:'A',label:'A',text:'5'},{id:'B',label:'B',text:'6'}],correctAnswer:{kind:'choice',optionIds:['A']}}};
  await context.route(url=>['fonts.googleapis.com','fonts.gstatic.com'].includes(url.hostname),route=>route.abort());
  await context.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname,method=route.request().method();
    let result={keys:[],invitations:[],collections:[],isAdmin:false,default_collection_id:null};
    if(path.endsWith('/auth/me'))result={user:{id:'test-user',name:'測試帳號',email:'user@example.test'}};
    else if(path.endsWith('/taxonomy'))result={tree:[{id:'math',label:'數學',children:[]}],counts:{},customNodes:[]};
    else if(path.endsWith('/me/public-profile'))result={profile:{display_name:'測試帳號'}};
    else if(path.endsWith('/dashboard'))result={summary:{total:0,resolved:0,unsolved:0,processing:0},subjects:[],top_unsolved_topics:[]};
    else if(path==='/api/keys'&&method==='POST'){const body=route.request().postDataJSON();keyRequests.push(body);result={key:'rda_example_fictional',key_prefix:'rda_example'};}
    else if(path==='/api/keys')result={keys:[]};
    else if(path.endsWith('/practice-sets/generate')){
      const body=route.request().postDataJSON();assert.equal(body.subjectId,'math');set={id:body.id,subjectId:'math',title:body.title,settings:body.settings,version:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),questions:[question,{...question,id:'entry2',questionId:'text:q2',content:{ocrText:'計算 3+4',questionType:'calculation',options:[],correctAnswer:{kind:'text',text:'7'}}}]};
      list=[{...set,questionCount:2,lastCompletedAt:null}];result=set;
    }else if(path.endsWith('/practice-sets'))result={items:list,nextCursor:null};
    else if(path.endsWith('/runs')&&method==='POST'){const body=route.request().postDataJSON();run={id:body.id,setId:set.id,startedAt:new Date().toISOString(),completedAt:null,...(journalMode?{history:{deadlineAt:new Date(Date.now()+600000).toISOString(),lockedAt:null,revealedAt:null}}:{})};result=run;}
    else if(path.endsWith('/runs')&&method==='GET')result={items:completed?[completed,{id:'unfinished',setId:set.id,startedAt:'2026-11-04T12:00:00.000Z',completedAt:null,summary:{correct:0,incorrect:0,skipped:0,durationMs:0}}]:[],nextCursor:null};
    else if(path.endsWith('/attempts')&&method==='POST'){submissions.push(route.request().postDataJSON());result=run;}
    else if(path.endsWith('/complete')){completed={...run,completedAt:new Date().toISOString(),summary:{correct:2,incorrect:0,skipped:0,durationMs:2000},responses:submissions.map(s=>({...s,result:'correct',gradingMethod:s.selfResult?'self':'automatic'}))};result=completed;}
    else if(run&&path.endsWith(`/runs/${run.id}`))result=completed?.id===run.id?completed:run;
    else if(path.endsWith('/sheet'))result={...set,questions:set.questions.map(question=>run.history.revealedAt?question:{...question,explanation:'',tags:[],content:{...question.content,correctAnswer:null}})};
    else if(path.endsWith('/phase-transitions')){
      const body=route.request().postDataJSON();
      if(body.action==='lock'){run.history.lockedAt=new Date().toISOString();lockedEntries??=body.entries;result={...run.history,entries:lockedEntries};}
      else if(body.action==='startExtension'){run.history.extensionStartedAt=new Date().toISOString();result={...run.history,entries:lockedEntries};}
      else if(body.action==='endExtension'){run.history.extensionLockedAt=new Date().toISOString();extendedEntries=body.entries;result=run.history;}
      else {assert.ok(run.history.lockedAt);run.history.revealedAt=new Date().toISOString();result=set;}
    }
    else if(path.endsWith('/phase-details'))result={confidence:{entry1:'certain'},extension:extendedEntries?[{entryId:'entry1',answer:extendedEntries.entry1.answer,durationMs:1500,result:'correct',gradingMethod:'automatic'}]:[],extensionWallMs:extendedEntries?2000:null};
    else if(path.endsWith('/comparison'))result={previous:null};
    else if(path.endsWith('/events')){
      if(method==='POST')for(const event of route.request().postDataJSON().events)events.set(event.eventId,event);
      result={items:[...events.values()],nextCursor:null};
    }
    else if(path.includes('/snapshots/')&&method==='PUT'){
      const snapshotId=path.split('/').at(-1),body=route.request().postDataJSON();
      snapshots.set(snapshotId,{...body,snapshotId,digest:body.ink?.strokes.length?'ink-digest':body.digest??null,verified:1});
      result={snapshotId};
    }
    else if(path.endsWith('/snapshots')){
      const phase=new URL(route.request().url()).searchParams.get('phase')||'official';
      result={items:[...snapshots.values()].reverse().filter(s=>(s.phase??'official')===phase).map(({ink,...snapshot})=>snapshot),nextCursor:null};
    }
    else if(path.endsWith('/assets/ink-digest'))result=[...snapshots.values()].find(s=>s.ink?.strokes.length).ink;
    else if(path.endsWith('/review'))result=method==='PUT'?{...route.request().postDataJSON(),version:1}:{reflection:null,cause:null,version:0};
    else if(set&&path.endsWith(`/practice-sets/${set.id}`))result=set;
    await route.fulfill({json:result});
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:4183/practice?subject=math',{waitUntil:'networkidle'});
  await page.getByRole('link',{name:'練習題組 / AI 出題'}).click();
  await page.getByRole('heading',{name:'AI 生成練習'}).waitFor();
  await page.getByLabel('題組名稱').fill('測試生成題組');
  await page.getByRole('button',{name:'生成題組',exact:true}).click();
  await page.getByText('計算 2+3',{exact:true}).waitFor();
  assert.equal(await page.getByText('正解',{exact:false}).count(),0);
  await page.getByRole('radio',{name:'A 5'}).check();
  await page.getByRole('button',{name:'下一題',exact:true}).click();
  await page.getByLabel('本次答案').fill('7');
  await page.getByRole('button',{name:'上一題',exact:true}).click();
  assert.ok(await page.getByRole('radio',{name:'A 5'}).isChecked());
  await page.getByRole('button',{name:'核對答案',exact:true}).click();
  await page.getByText('正解',{exact:false}).waitFor();
  await page.getByRole('button',{name:'下一題',exact:true}).click();
  await page.getByRole('button',{name:'答對',exact:true}).click();
  await page.getByRole('button',{name:'確認提交',exact:true}).click();
  await page.getByRole('heading',{name:'練習完成'}).waitFor();
  assert.equal(submissions.length,2);assert.deepEqual(submissions[0].answer,{kind:'choice',optionIds:['A']});assert.equal(submissions[1].selfResult,'correct');
  assert.equal(submissions[0].revisits,1);assert.ok(submissions.every(s=>s.durationMs>=0));
  await page.getByRole('button',{name:'返回題組'}).click();await page.getByRole('heading',{name:'測試生成題組'}).waitFor();
  await page.getByRole('button',{name:'歷次紀錄'}).click();
  await page.getByRole('heading',{name:'歷次作答紀錄'}).waitFor();
  await page.getByText('未完成',{exact:true}).waitFor();
  await page.getByRole('button',{name:/已完成.*查看結果/}).click();
  await page.getByText('答對率 100%',{exact:true}).waitFor();
  await page.getByText('第 1 題',{exact:true}).click();
  await page.locator('details[open]').getByText('當時正解',{exact:false}).waitFor();
  await page.getByRole('button',{name:'返回紀錄'}).click();
  await page.getByText('未完成',{exact:true}).waitFor();
  await page.getByRole('button',{name:'返回題組'}).click();
  journalMode=true;
  submissions.length=0;
  const firstJournalRequest=page.waitForRequest(request=>request.url().endsWith('/runs')&&request.method()==='POST');
  await page.getByRole('button',{name:'開始練習'}).click();
  assert.equal((await firstJournalRequest).postDataJSON().historyVersion,1);
  await page.getByText('計算 2+3',{exact:true}).waitFor();
  await page.getByRole('radio',{name:'B 6'}).check();
  await page.getByRole('button',{name:'有把握',exact:true}).click();
  const canvas=page.locator('[data-practice-scratchpad] canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box=await canvas.boundingBox();
  await page.mouse.move(box.x+30,box.y+30);
  await page.mouse.down();
  await page.mouse.move(box.x+100,box.y+90,{steps:8});
  await page.mouse.up();
  await page.getByRole('button',{name:'離開練習'}).click();
  await page.reload({waitUntil:'networkidle'});
  await page.getByRole('button',{name:'繼續練習'}).click();
  await page.getByRole('radio',{name:'B 6'}).waitFor();
  assert.ok(await page.getByRole('radio',{name:'B 6'}).isChecked());
  assert.equal(await page.getByText('正解',{exact:false}).count(),0);
  assert.equal(await page.getByRole('button',{name:'有把握',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'結束正式作答'}).click();
  await page.getByRole('button',{name:'不看答案，繼續作答'}).click();
  await page.getByText(/延長作答 · 第/).waitFor();
  assert.equal(await page.getByText('正解',{exact:false}).count(),0);
  await page.getByRole('button',{name:'上一題',exact:true}).click();
  assert.ok(await page.getByRole('radio',{name:'B 6'}).isChecked());
  await page.getByRole('radio',{name:'A 5'}).check();
  await page.getByRole('button',{name:'結束延長'}).click();
  await page.getByText('正解',{exact:false}).waitFor();
  assert.deepEqual(lockedEntries.entry1.answer,{kind:'choice',optionIds:['B']});
  assert.deepEqual(extendedEntries.entry1.answer,{kind:'choice',optionIds:['A']});
  assert.ok(await page.getByRole('radio',{name:'B 6'}).isChecked());
  await page.getByRole('button',{name:'確認提交'}).click();
  await page.getByRole('heading',{name:'練習完成'}).waitFor();
  await page.waitForFunction(()=>document.body.textContent.includes('練習完成'));
  await page.getByText('第 1 題',{exact:true}).click();
  await page.getByRole('button',{name:'回看草稿與作答歷程'}).click();
  await page.getByRole('button',{name:/離題/}).first().click();
  await page.locator('details[open] canvas').waitFor();
  await page.getByRole('button',{name:'我的檢討'}).click();
  await page.getByLabel('我的逐題檢討').fill('先算加法，再檢查選項。');
  await page.getByLabel('為何卡住（選填）').fill('把兩個條件混在一起。');
  await page.getByRole('button',{name:'儲存檢討'}).click();
  await page.getByText('已儲存',{exact:true}).waitFor();
  await page.getByRole('button',{name:'延長作答',exact:true}).click();
  await page.getByRole('button',{name:'訂正',exact:true}).click();
  await page.getByRole('button',{name:'新增訂正快照'}).click();
  const correctionCanvas=page.locator('[data-practice-scratchpad] canvas');
  await correctionCanvas.scrollIntoViewIfNeeded();
  const correctionBox=await correctionCanvas.boundingBox();
  await page.mouse.move(correctionBox.x+20,correctionBox.y+30);
  await page.mouse.down();
  await page.mouse.move(correctionBox.x+100,correctionBox.y+100,{steps:8});
  await page.mouse.up();
  await page.getByRole('button',{name:'保存訂正快照'}).click();
  await page.getByRole('button',{name:/手動保存/}).waitFor();
  await page.getByRole('button',{name:'配速與跨次比較'}).click();
  await page.getByText('這是此題組第一次完成的作答。').waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.goto('http://127.0.0.1:4183/settings#profile',{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:'API Key 管理'}).waitFor();
  const access=page.getByLabel('用途與權限');assert.equal(await access.inputValue(),'read');
  await access.selectOption('delete');await page.getByRole('button',{name:'生成 Key'}).click();await page.getByText('rda_example_fictional',{exact:true}).waitFor();
  assert.equal(keyRequests[0].access,'delete');assert.deepEqual(errors,[]);
  console.log('Mobile practice sets, journal resume, draft review and scoped-key creation passed.');
  await context.close();
}finally{await browser.close();}
