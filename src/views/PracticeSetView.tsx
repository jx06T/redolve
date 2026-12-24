import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { requestPracticeSet as api } from '../services/practiceSetService';
import { API_BASE } from '../services/api';
import { RichText } from '../components/RichText';
import { DrawCanvas } from '../components/DrawCanvas';
import { FloatingPenToolbar } from '../components/FloatingPenToolbar';
import { PracticeImage } from '../components/PracticeQuestionCard';
import { PracticeSetHistory } from '../components/PracticeSetHistory';
import { PracticeSetRunResult } from '../components/PracticeSetRunResult';
import { displayAnswer, type LearningAnswer } from '../types/learning';
import type { DrawData, TaxonomyNode } from '../types';
import type { PracticeSet, PracticeSetSummary, SetEntry, SetRun } from '../types/practiceSet';
import { gradePractice } from '../types/practice';
import { blankRunDraft, usePracticeRunJournal } from '../hooks/usePracticeRunJournal';
import { clearRunSession, getRunDrafts, getRunSession, getRunSessions, putRunSession, runPath, syncOtherRuns, type RunDraft } from '../services/practiceRunJournal';
import { confidenceLabels, type OfficialAnswer, type RunConfidence, type RunHistoryState } from '../types/practiceRunHistory';

const button='min-h-11 rounded-xl border border-border-subtle bg-surface px-4 py-2 text-sm disabled:opacity-40';
const primary=button+' border-primary/30 bg-primary/10 text-primary';
const field='mt-1 block w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm';
const blank=blankRunDraft;
const selection=(entry:SetEntry)=>['single_choice','multiple_choice'].includes(entry.content.questionType);
const automatic=(entry:SetEntry)=>selection(entry)&&entry.content.correctAnswer?.kind==='choice';
const flattenTopics=(nodes:TaxonomyNode[]):TaxonomyNode[]=>nodes.flatMap(node=>[node,...flattenTopics(node.children||[])]);

function SetQuestion({entry,draft,change,changeAnswer,changeInk,commitAnswer,clearInk,review,frozen,showTags,showHints,showAnswer,showConfidence}: {
  entry:SetEntry;draft:RunDraft;change:(patch:Partial<RunDraft>)=>void;
  changeAnswer:(answer:LearningAnswer,mode:'immediate'|'settle'|'compose')=>void;changeInk:(ink:DrawData,erased:boolean)=>void;
  commitAnswer:()=>void;clearInk?:()=>void;review:boolean;frozen:boolean;showTags:boolean;showHints:boolean;showAnswer:boolean;showConfidence:boolean;
}) {
  const tool=useStore(s=>s.tool),penColor=useStore(s=>s.penColor),penWidth=useStore(s=>s.penWidth);
  const [image,setImage]=useState(false);
  const [height,setHeight]=useState(draft.ink?.calcSpaceHeight||360);
  const [canvasRevision,setCanvasRevision]=useState(0);
  const composing=useRef(false);
  return <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
    {showTags&&entry.tags.length>0&&<div className="flex flex-wrap gap-2 text-xs text-text-muted">{entry.tags.map(tag=><span key={tag} className="rounded-xl bg-page-bg px-2 py-1">#{tag}</span>)}</div>}
    <RichText text={entry.content.ocrText} className="leading-relaxed" />
    {selection(entry)?<fieldset disabled={frozen} className="space-y-2"><legend className="sr-only">作答</legend>{entry.content.options.map(option=><label key={option.id} className="flex min-h-12 items-center gap-3 rounded-xl border border-border-subtle p-3">
      <input type={entry.content.questionType==='single_choice'?'radio':'checkbox'} name={entry.id} checked={draft.answer?.kind==='choice'&&draft.answer.optionIds.includes(option.id)} onChange={e=>{const previous=draft.answer?.kind==='choice'?draft.answer.optionIds:[];changeAnswer({kind:'choice',optionIds:entry.content.questionType==='single_choice'?[option.id]:e.target.checked?[...previous,option.id]:previous.filter(id=>id!==option.id)},'immediate');}} />
      <span className="min-w-0 break-words">{option.label}　<RichText text={option.text} inline /></span></label>)}</fieldset>:<label className="block text-sm">本次答案<textarea readOnly={frozen} value={draft.answer?.kind==='text'?draft.answer.text:''}
        onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={e=>{composing.current=false;changeAnswer(e.currentTarget.value?{kind:'text',text:e.currentTarget.value}:null,'settle');}}
        onChange={e=>changeAnswer(e.target.value?{kind:'text',text:e.target.value}:null,composing.current?'compose':'settle')} onBlur={commitAnswer} rows={3} maxLength={16000} className="mt-2 w-full rounded-xl border border-border-subtle bg-page-bg p-3" /></label>}
    {showConfidence&&<fieldset className="flex flex-wrap gap-2" disabled={frozen}><legend className="mb-1 text-xs text-text-muted">作答信心（選填）</legend>
      {(Object.keys(confidenceLabels) as RunConfidence[]).map(value=><button key={value} type="button" aria-pressed={draft.confidence===value}
        className={draft.confidence===value?primary:button} onClick={()=>change({confidence:draft.confidence===value?undefined:value})}>{confidenceLabels[value]}</button>)}
    </fieldset>}
    {entry.imageUrl&&<button className={button} onClick={()=>{setImage(true);if(!frozen)change({usedOriginalImage:true});}}>檢視原圖</button>}
    {(showAnswer||review)&&<div className="rounded-xl bg-page-bg p-4 text-sm"><p>正解　<RichText text={displayAnswer(entry.content.correctAnswer,entry.content)} inline /></p>{(showHints||review)&&entry.explanation&&<RichText text={entry.explanation} className="mt-2" />}</div>}
    {review&&!automatic(entry)&&<div className="flex flex-wrap gap-2"><button className={button+(draft.selfResult==='correct'?' border-status-resolved bg-status-resolved/15':'')} onClick={()=>change({selfResult:'correct',skipped:false})}>答對</button><button className={button+(draft.selfResult==='incorrect'?' border-status-eraser bg-status-eraser/15':'')} onClick={()=>change({selfResult:'incorrect',skipped:false})}>答錯</button><button aria-pressed={draft.skipped} className={button+(draft.skipped?' bg-primary/10 text-primary':'')} onClick={()=>change({selfResult:undefined,skipped:true})}>略過</button></div>}
    {(!frozen||Boolean(draft.ink?.strokes.length))&&<>
      <div className="flex items-center justify-between gap-2 text-sm text-text-muted"><span>{frozen?'本次草稿':'草稿'}</span>
        {!frozen&&<div className="flex gap-2">{clearInk&&draft.ink?.strokes.length?<button className={button} onClick={()=>{clearInk();setCanvasRevision(n=>n+1);}}>清空</button>:null}<button className={button} onClick={()=>setHeight(h=>h+160)}>延伸</button></div>}
      </div>
      <div data-practice-scratchpad className="relative overflow-hidden rounded-2xl border border-border-subtle bg-page-bg" style={{height}}>
        <DrawCanvas key={canvasRevision} initialDrawData={draft.ink} calcSpaceHeight={height} readOnly={frozen} activeTool={tool} activeColor={penColor} activeWidth={penWidth}
          onSaveDrawData={ink=>changeInk(ink,false)} onSaveErasedDrawData={ink=>changeInk(ink,true)}/>
      </div>{!frozen&&<FloatingPenToolbar />}
    </>}
    {image&&entry.imageUrl&&<PracticeImage url={`${API_BASE.replace(/\/api\/?$/,'')}${entry.imageUrl}`} close={()=>setImage(false)} />}
  </section>;
}

function SetPractice({initialSet,run,uid,initialIndex,initialDrafts,initialExtension,onExit}: {
  initialSet:PracticeSet;run:SetRun;uid:string;initialIndex:number;initialDrafts:Record<string,RunDraft>;
  initialExtension:Record<string,RunDraft>;onExit:()=>void;
}) {
  const [set,setSet]=useState(initialSet),[index,setIndex]=useState(initialIndex),[review,setReview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState<SetRun|null>(run.completedAt?run:null),[now,setNow]=useState(Date.now());
  const [history,setHistory]=useState(run.history);
  const submission=useRef<Record<string,unknown>[]|null>(null),lock=useRef(false);
  const entry=set.questions[index];
  const path=runPath(set.id,run.id);
  const extending=!!history?.extensionStartedAt&&!history.extensionLockedAt;
  const choosing=!!history?.deadlineAt&&!!history.lockedAt&&!history.revealedAt&&!history.extensionStartedAt;
  const limit=history?.deadlineAt?Date.parse(history.deadlineAt):set.settings.timeLimitMinutes?Date.parse(run.startedAt)+set.settings.timeLimitMinutes*60000:null;
  const remaining=limit===null?null:Math.max(0,Math.ceil((limit-now)/1000));
  const currentRun={...run,history};
  const official=usePracticeRunJournal(uid,set.id,currentRun,initialDrafts,entry?.id,review||busy||!!history?.lockedAt);
  const extension=usePracticeRunJournal(uid,set.id,currentRun,initialExtension,entry?.id,!extending||busy,'extension');
  const journal=extending?extension:official;
  const {drafts}=journal, draft=entry?(drafts[entry.id]||blank()):blank();
  const savePosition=(next:number,state=history)=>{if(state&&!done)void putRunSession(uid,{set:initialSet,run:{...run,history:state},index:next}).catch(e=>setError(e.message));};
  const canEdit=!review&&(extending||!history?.lockedAt&&remaining!==0);
  const navigate=(next:number)=>{
    if(next===index)return;
    const target=set.questions[next];
    if(canEdit){if(entry)journal.leave(entry.id);if(target)journal.enter(target.id);}
    setIndex(next);savePosition(next);
  };
  const transition=async(action:()=>Promise<void>)=>{
    if(lock.current||done)return;
    lock.current=true;setBusy(true);setError('');
    try{await action();}catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  };
  const adopt=(state:RunHistoryState,next=index)=>{setHistory(state);savePosition(next,state);};
  const reveal=async(state?:RunHistoryState,entries?:Record<string,OfficialAnswer>)=>{
    if(!entries){
      const frozen=await api<RunHistoryState & {entries:Record<string,OfficialAnswer>}>(path+'/phase-transitions','POST',{action:'lock',entries:{}});
      entries=frozen.entries;
      state=frozen;
    }
    if(entries)official.adoptOfficial(entries,set.questions.map(q=>q.id));
    setSet(await official.reveal());
    if(state)adopt({...state,revealedAt:state.revealedAt||new Date().toISOString()},0);
    setReview(true);setIndex(0);
  };
  const closeOfficial=()=>transition(async()=>{
    if(!history){
      if(entry)official.leave(entry.id);
      setReview(true);setIndex(0);return;
    }
    const {entries,...state}=await official.freeze(remaining===0?'timeout':'submit');
    adopt(state);
    if(!history.deadlineAt||state.revealedAt)await reveal(state,entries);
    else if(entries)official.adoptOfficial(entries,set.questions.map(q=>q.id));
  });
  const beginExtension=()=>transition(async()=>{
    const {entries,...state}=await api<RunHistoryState & {entries:Record<string,OfficialAnswer>}>(path+'/phase-transitions','POST',{action:'startExtension'});
    extension.initializeExtension(entries,official.draftRef.current);
    const firstBlank=set.questions.findIndex(q=>!entries[q.id]?.answer);
    const next=firstBlank<0?index:firstBlank;
    adopt(state,next);setIndex(next);
  });
  const closeExtension=()=>transition(async()=>{const state=await extension.freeze('submit');adopt(state);await reveal(state);});
  useEffect(()=>{if(review||history?.lockedAt||limit===null)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[review,limit,history?.lockedAt]);
  const expired=remaining===0;
  useEffect(()=>{
    if(!history?.lockedAt&&expired)void closeOfficial();
    else if(extending&&!Object.keys(initialExtension).length){
      void transition(async()=>{
        const {entries,...state}=await api<RunHistoryState & {entries:Record<string,OfficialAnswer>}>(path+'/phase-transitions','POST',{action:'startExtension'});
        extension.initializeExtension(entries,official.draftRef.current);adopt(state);
      });
    }
    else if(run.history?.revealedAt||run.history?.extensionLockedAt)void transition(()=>reveal(run.history));
  },[expired,run.id]);
  const skipped=(q:SetEntry,d:RunDraft)=>automatic(q)?!d.answer||d.answer.kind==='choice'&&!d.answer.optionIds.length:!!d.skipped||!d.answer&&!d.ink?.strokes.length&&!d.selfResult;
  const finish=async()=>{
    if(lock.current)return;setError('');
    if(set.questions.some(q=>{const d=drafts[q.id]||blank();return !automatic(q)&&!skipped(q,d)&&!d.selfResult;})){setError('請先為非選擇題確認答對、答錯或略過。');return;}
    lock.current=true;setBusy(true);
    try{
      if(!submission.current){
        const latest=run.history?await api<SetRun>(runPath(set.id,run.id)):run;
        const submitted=new Set(latest.responses?.map(response=>response.entryId));
        submission.current=set.questions.filter(q=>!submitted.has(q.id)).map(q=>{const d=drafts[q.id]||blank();return {id:crypto.randomUUID(),runId:run.id,entryId:q.id,answer:d.answer,selfResult:d.selfResult,skipped:skipped(q,d),durationMs:d.durationMs,revisits:d.revisits,answerChanges:d.answerChanges,usedOriginalImage:d.usedOriginalImage,answeredAt:d.answeredAt??new Date().toISOString(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone};});
      }
      for(const response of submission.current)await api(`/${set.id}/attempts`,'POST',response);
      const result=await api<SetRun>(`/${set.id}/runs/${run.id}/complete`,'POST');setDone(result);
      if(run.history)await clearRunSession(uid,set.id,run.id);
    }catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  };
  if(done)return <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-5">
    <h2 className="text-lg font-semibold">練習完成</h2><PracticeSetRunResult set={set} run={done} /><button className={primary} onClick={onExit}>返回題組</button>
  </section>;
  if(!entry)return <p>題組目前沒有可用題目。</p>;
  const exit=async()=>{
    if(canEdit)journal.leave(entry.id);
    try{await journal.waitForLocalWrites();onExit();}catch(e){setError((e as Error).message);}
  };
  if(choosing)return <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">正式作答已鎖定</h2>
      <button className={button} disabled={busy} onClick={()=>void exit()}>離開練習</button></div>
    <p className="text-sm text-text-muted">可以直接核對答案，也可以先繼續寫，延長作答會另外計時。</p>
    <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy} onClick={()=>void beginExtension()}>不看答案，繼續作答</button>
      <button className={button} disabled={busy} onClick={()=>void transition(()=>reveal(history))}>結束並核對答案</button></div>
    {error&&<p role="alert" className="text-sm text-status-eraser">{error}</p>}
  </section>;
  const frozen=busy||!canEdit;
  let autoResult:string|undefined;if(review&&automatic(entry)&&draft.answer){try{autoResult=gradePractice(entry.content,draft.answer).result;}catch{}}
  return <div className="space-y-4 pb-20"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{set.title}</h2><span className="text-sm text-text-muted">{review?'核對答案':`${extending?'延長作答 · ':''}第 ${index+1}／${set.questions.length} 題`}{remaining!==null&&!review&&!extending&&` · ${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`}</span><button className={button} disabled={busy} onClick={()=>void exit()}>離開練習</button></div>
    <div className="flex flex-wrap gap-1.5">{set.questions.map((q,i)=><button key={q.id} disabled={busy||!!submission.current} aria-current={i===index?'step':undefined} className={'size-10 rounded-xl border border-border-subtle text-xs '+(i===index?'bg-primary/15 text-primary':drafts[q.id]?.answer?'bg-status-resolved/10':'bg-surface')} onClick={()=>navigate(i)}>{i+1}</button>)}</div>
    <SetQuestion key={`${extending?'extension':'official'}:${entry.id}`} entry={entry} draft={draft} change={patch=>{
      if(!submission.current&&(!frozen||review))journal.update(entry.id,patch,'confidence' in patch?'confidence':undefined);
    }}
      changeAnswer={(answer,mode)=>{if(!frozen)journal.changeAnswer(entry.id,answer,mode);}} commitAnswer={()=>{if(!frozen)journal.commitAnswer(entry.id);}}
      changeInk={(ink,erased)=>{if(!frozen)journal.updateInk(entry.id,ink,erased);}} clearInk={run.history?()=>journal.clearInk(entry.id):undefined}
      review={review} frozen={frozen} showTags={!set.settings.hideTags} showAnswer={!history&&!set.settings.hideAnswers} showHints={!set.settings.hideHints} showConfidence={!!history&&!extending&&!review&&!history.lockedAt}/>
    {autoResult&&<p className={autoResult==='correct'?'text-status-resolved':'text-status-eraser'}>{autoResult==='correct'?'答對':'答錯'}</p>}
    {error&&<p role="alert" className="text-status-eraser text-sm">{error}</p>}
    {history&&<p className="text-xs text-text-muted" role="status">{journal.localError||(official.syncStatus==='saved'?'歷程已同步':official.syncStatus==='pending'?'待同步':'同步失敗')}{(journal.localError||official.syncStatus==='failed')&&<button type="button" className="ml-2 underline" onClick={()=>{journal.retry();official.retry();}}>重試</button>}</p>}
    <div className="sticky bottom-16 md:bottom-2 z-10 grid grid-cols-3 gap-2 rounded-2xl border border-border-subtle bg-surface p-2"><button className={button} disabled={index===0||busy||!!submission.current} onClick={()=>navigate(index-1)}>上一題</button><button className={button} disabled={index===set.questions.length-1||busy||!!submission.current} onClick={()=>navigate(index+1)}>下一題</button><button className={primary} disabled={busy} onClick={()=>review?void finish():extending?void closeExtension():history?.lockedAt?void transition(()=>reveal(history)):void closeOfficial()}>{busy?'儲存中…':review?submission.current?'重試儲存':'確認提交':extending?'結束延長':history?.lockedAt?'核對答案':history?.deadlineAt?'結束正式作答':history?'交卷並核對':'核對答案'}</button></div>
  </div>;
}

export function PracticeSetView(){
  const uid=useStore(s=>s.currentUser?.id),tree=useStore(s=>s.taxonomies),[params]=useSearchParams();
  const [items,setItems]=useState<PracticeSetSummary[]>([]),[cursor,setCursor]=useState<string|null>(null),[subject,setSubject]=useState(params.get('subject')||''),[title,setTitle]=useState(''),[count,setCount]=useState(5),[difficulty,setDifficulty]=useState<'easy'|'medium'|'hard'>('medium'),[minutes,setMinutes]=useState(''),[instructions,setInstructions]=useState(''),[questionIds,setQuestionIds]=useState(params.get('questions')||''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[active,setActive]=useState<{uid:string;initialSet:PracticeSet;run:SetRun;initialIndex:number;initialDrafts:Record<string,RunDraft>;initialExtension:Record<string,RunDraft>}|null>(null);
  const generationId=useRef<string|null>(null),locked=useRef(false);
  const [weaknessIds,setWeaknessIds]=useState(params.get('weaknesses')||'');
  const [topic,setTopic]=useState('');
  const [history,setHistory]=useState<PracticeSetSummary|null>(null);
  const [resumable,setResumable]=useState<PracticeSetSummary[]>([]);
  const units=flattenTopics(tree.find(node=>node.id===subject)?.children||[]);
  const changeSubject=(next:string)=>{setSubject(next);setTopic('');setQuestionIds('');setWeaknessIds('');generationId.current=null;};
  const load=async(next?:string)=>{const page=await api<{items:PracticeSetSummary[];nextCursor:string|null}>(`?limit=30${next?'&cursor='+encodeURIComponent(next):''}`);setItems(old=>next?[...old,...page.items]:page.items);setCursor(page.nextCursor);};
  const readResumable=async(accountId:string)=>{
    const sessions=await getRunSessions(accountId);
    if(useStore.getState().currentUser?.id===accountId)setResumable(sessions.map(({set})=>({...set,questionCount:set.questions.length,lastCompletedAt:null})));
  };
  useEffect(()=>{
    setItems([]);setResumable([]);
    if(uid){void load().catch(e=>setError(e.message));void readResumable(uid).catch(()=>{});}
  },[uid]);
  useEffect(()=>{
    if(!uid)return;
    const controller=new AbortController();
    let syncing=false;
    const sync=()=>{
      if(syncing||!navigator.onLine)return;
      syncing=true;
      void syncOtherRuns(uid,active?.run.id,controller.signal).catch(()=>{}).finally(()=>{syncing=false;});
    };
    sync();
    const timer=setInterval(sync,10000);
    window.addEventListener('online',sync);
    return()=>{controller.abort();clearInterval(timer);window.removeEventListener('online',sync);};
  },[uid,active?.run.id]);
  const listed=[...resumable.filter(set=>!items.some(item=>item.id===set.id)),...items];
  const run=async(action:()=>Promise<void>)=>{if(locked.current)return;locked.current=true;setBusy(true);setError('');try{await action();}catch(e){setError((e as Error).message);}finally{setBusy(false);locked.current=false;}};
  const start=async(id:string)=>{
    if(!uid)return;
    const pending=await getRunSession(uid,id);
    if(pending){
      let run=pending.run;
      try{run=await api<SetRun>(runPath(id,run.id));}catch(e){if(!(e instanceof TypeError))throw e;}
      if(!run.completedAt){
        const [initialDrafts,initialExtension]=await Promise.all([getRunDrafts(uid,run.id),getRunDrafts(uid,run.id,'extension')]);
        setActive({uid,initialSet:pending.set,run,initialIndex:pending.index,initialDrafts,initialExtension});
        return;
      }
      await clearRunSession(uid,id,run.id);
    }
    const run=await api<SetRun>(`/${id}/runs`,'POST',{id:crypto.randomUUID(),historyVersion:1});
    const set=await api<PracticeSet>(run.history?runPath(id,run.id)+'/sheet':`/${id}`);
    if(!set.questions.length)throw Error('題組沒有可用題目');
    if(run.history)await putRunSession(uid,{set,run,index:0});
    setActive({uid,initialSet:set,run,initialIndex:0,initialDrafts:{},initialExtension:{}});
  };
  const generate=()=>void run(async()=>{const set=await api<PracticeSet>('/generate','POST',{id:generationId.current??(generationId.current=crypto.randomUUID()),subjectId:subject,topicId:topic||undefined,title:title.trim()||`${tree.find(t=>t.id===subject)?.label||'科目'} AI 練習`,count,difficulty,instructions,questionIds:questionIds.split(',').map(s=>s.trim()).filter(Boolean).slice(0,10),weaknessIds:weaknessIds.split(',').map(s=>s.trim()).filter(Boolean).slice(0,12),settings:{timeLimitMinutes:minutes?Number(minutes):null,hideTags:true,hideAnswers:true,hideHints:true}});await load();await start(set.id);generationId.current=null;});
  if(!uid)return <p className="p-5">請先登入以使用練習題組。</p>;
  return <div className="mx-auto max-w-5xl space-y-5 pb-8 text-text-main"><header className="flex flex-wrap items-center gap-3"><h1 className="mr-auto text-xl font-semibold">練習題組</h1>{!active&&!history&&<Link className={button} to="/practice">原題練習</Link>}</header>
    {active?.uid===uid?<SetPractice key={active.run.id} {...active} onExit={()=>{setActive(null);void readResumable(uid).catch(()=>{});void load().catch(e=>setError(e.message));}}/>:history?<PracticeSetHistory key={history.id} set={history} onBack={()=>setHistory(null)}/>:<>
      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-5"><h2 className="font-semibold">AI 生成練習</h2><fieldset disabled={busy} className="space-y-4" onChange={()=>{generationId.current=null;}}><div className="grid grid-cols-2 sm:grid-cols-4 gap-3"><label className="text-sm">科目<select className={field} value={subject} onChange={e=>changeSubject(e.target.value)}><option value="">選擇科目</option>{tree.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label><label className="text-sm">題數<select className={field} value={count} onChange={e=>setCount(Number(e.target.value))}>{[3,5,10].map(n=><option key={n}>{n}</option>)}</select></label><label className="text-sm">難度<select className={field} value={difficulty} onChange={e=>setDifficulty(e.target.value as typeof difficulty)}><option value="easy">基礎</option><option value="medium">一般</option><option value="hard">進階</option></select></label><label className="text-sm">時間（分鐘）<input className={field} type="number" min={1} max={600} value={minutes} onChange={e=>setMinutes(e.target.value)} placeholder="不限"/></label></div>
      {!!units.length&&<label className="block text-sm">單元<select className={field} value={topic} onChange={e=>setTopic(e.target.value)}><option value="">全科混合</option>{units.map(node=><option key={node.id} value={node.id}>{node.label}</option>)}</select></label>}
      <label className="text-sm block">題組名稱<input className={field} value={title} onChange={e=>setTitle(e.target.value)} maxLength={160} placeholder="例如：今日數學混合練習"/></label><label className="text-sm block">出題方向（選填）<textarea className={field} rows={3} value={instructions} onChange={e=>setInstructions(e.target.value)} maxLength={2000} placeholder="例如：結合指對數和不等式，著重參數條件"/></label>{questionIds&&<p className="text-sm text-text-muted">已帶入 {questionIds.split(',').length} 道參考原題　<button className="underline" onClick={()=>setQuestionIds('')}>清除</button></p>}
      {weaknessIds&&<p className="text-sm text-text-muted">已帶入 {weaknessIds.split(',').length} 個弱點　<button className="underline" onClick={()=>{setWeaknessIds('');generationId.current=null;}}>清除</button></p>}
      <button className={primary} disabled={busy||!subject||!!minutes&&(Number(minutes)<1||Number(minutes)>600)} onClick={generate}>{busy?'處理中…':'生成題組'}</button></fieldset></section>
      <section className="space-y-3"><h2 className="font-semibold">我的題組</h2>{listed.length===0&&!busy&&<p className="text-sm text-text-muted">尚未建立練習題組。</p>}{listed.map(set=><div key={set.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-4"><div className="min-w-0 flex-1 basis-40"><h3 className="font-medium truncate">{set.title}</h3><p className="text-xs text-text-muted mt-1">{tree.find(t=>t.id===set.subjectId)?.label||set.subjectId} · {set.questionCount} 題{set.settings.timeLimitMinutes?` · ${set.settings.timeLimitMinutes} 分鐘`:''}</p>{set.lastCompletedAt&&<p className="text-xs text-text-muted">最近完成 {new Date(set.lastCompletedAt).toLocaleDateString()}</p>}</div><div className="ml-auto flex shrink-0 gap-2"><button className={button} disabled={busy} onClick={()=>setHistory(set)}>歷次紀錄</button><button className={primary} disabled={busy} onClick={()=>void run(()=>start(set.id))}>{resumable.some(item=>item.id===set.id)?'繼續練習':'開始練習'}</button></div></div>)}{cursor&&<button className={button} disabled={busy} onClick={()=>void run(()=>load(cursor))}>載入更多</button>}</section>
    </>}{error&&<p role="alert" className="text-status-eraser text-sm">{error}</p>}</div>;
}
