import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useStore } from '../store/useStore';
import { sharingApi } from '../services/sharingApi';
import { API_BASE } from '../services/api';
import { RichText } from '../components/RichText';
import { DrawCanvas } from '../components/DrawCanvas';
import { FloatingPenToolbar } from '../components/FloatingPenToolbar';
import { PracticeImage } from '../components/PracticeQuestionCard';
import { displayAnswer, type LearningAnswer } from '../types/learning';
import type { DrawData, TaxonomyNode } from '../types';
import type { PracticeSet, PracticeSetSummary, SetEntry, SetRun } from '../types/practiceSet';
import { gradePractice } from '../types/practice';

const button='min-h-11 rounded-xl border border-border-subtle bg-surface px-4 py-2 text-sm disabled:opacity-40';
const primary=button+' border-primary/30 bg-primary/10 text-primary';
const field='mt-1 block w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm';
const path='/study-sets/practice-sets';
const api=<T,>(suffix='',method='GET',body?:unknown)=>sharingApi<T>(path+suffix,method,body);
type Draft={answer:LearningAnswer;ink?:DrawData;revisits:number;changes:number;durationMs:number;usedOriginalImage:boolean;selfResult?:'correct'|'incorrect'};
const blank=():Draft=>({answer:null,revisits:0,changes:0,durationMs:0,usedOriginalImage:false});
const selection=(entry:SetEntry)=>['single_choice','multiple_choice'].includes(entry.content.questionType);
const automatic=(entry:SetEntry)=>selection(entry)&&entry.content.correctAnswer?.kind==='choice';
const flattenTopics=(nodes:TaxonomyNode[]):TaxonomyNode[]=>nodes.flatMap(node=>[node,...flattenTopics(node.children||[])]);

function SetQuestion({entry,draft,change,review,showTags,showHints,showAnswer}: {entry:SetEntry;draft:Draft;change:(patch:Partial<Draft>)=>void;review:boolean;showTags:boolean;showHints:boolean;showAnswer:boolean}) {
  const tool=useStore(s=>s.tool),penColor=useStore(s=>s.penColor),penWidth=useStore(s=>s.penWidth);
  const [image,setImage]=useState(false);
  const [height,setHeight]=useState(draft.ink?.calcSpaceHeight||360);
  const answer=(next:LearningAnswer)=>change({answer:next,changes:draft.changes+1});
  return <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
    {showTags&&entry.tags.length>0&&<div className="flex flex-wrap gap-2 text-xs text-text-muted">{entry.tags.map(tag=><span key={tag} className="rounded-xl bg-page-bg px-2 py-1">#{tag}</span>)}</div>}
    <RichText text={entry.content.ocrText} className="leading-relaxed" />
    {selection(entry)?<fieldset disabled={review} className="space-y-2"><legend className="sr-only">作答</legend>{entry.content.options.map(option=><label key={option.id} className="flex min-h-12 items-center gap-3 rounded-xl border border-border-subtle p-3">
      <input type={entry.content.questionType==='single_choice'?'radio':'checkbox'} name={entry.id} checked={draft.answer?.kind==='choice'&&draft.answer.optionIds.includes(option.id)} onChange={e=>{const previous=draft.answer?.kind==='choice'?draft.answer.optionIds:[];answer({kind:'choice',optionIds:entry.content.questionType==='single_choice'?[option.id]:e.target.checked?[...previous,option.id]:previous.filter(id=>id!==option.id)});}} />
      <span className="min-w-0 break-words">{option.label}　<RichText text={option.text} inline /></span></label>)}</fieldset>:<label className="block text-sm">本次答案<textarea readOnly={review} value={draft.answer?.kind==='text'?draft.answer.text:''} onChange={e=>answer(e.target.value?{kind:'text',text:e.target.value}:null)} rows={3} maxLength={16000} className="mt-2 w-full rounded-xl border border-border-subtle bg-page-bg p-3" /></label>}
    {entry.imageUrl&&<button className={button} onClick={()=>{setImage(true);if(!review)change({usedOriginalImage:true});}}>檢視原圖</button>}
    {(showAnswer||review)&&<div className="rounded-xl bg-page-bg p-4 text-sm"><p>正解　<RichText text={displayAnswer(entry.content.correctAnswer,entry.content)} inline /></p>{(showHints||review)&&entry.explanation&&<RichText text={entry.explanation} className="mt-2" />}</div>}
    {review&&!automatic(entry)&&<div className="flex gap-2"><button className={button+(draft.selfResult==='correct'?' border-status-resolved bg-status-resolved/15':'')} onClick={()=>change({selfResult:'correct'})}>答對</button><button className={button+(draft.selfResult==='incorrect'?' border-status-eraser bg-status-eraser/15':'')} onClick={()=>change({selfResult:'incorrect'})}>答錯</button><button className={button} onClick={()=>change({selfResult:undefined,answer:null,ink:undefined})}>略過</button></div>}
    {review&&draft.ink?.strokes.length&&<div className="space-y-2"><p className="text-sm text-text-muted">本次草稿</p><div className="overflow-hidden rounded-2xl border border-border-subtle bg-page-bg" style={{height}}><DrawCanvas initialDrawData={draft.ink} calcSpaceHeight={height} readOnly/></div></div>}
    {!review&&<><div className="flex items-center justify-between text-sm text-text-muted"><span>草稿</span><button className={button} onClick={()=>setHeight(h=>h+160)}>延伸</button></div><div data-practice-scratchpad className="relative overflow-hidden rounded-2xl border border-border-subtle bg-page-bg" style={{height}}><DrawCanvas initialDrawData={draft.ink} calcSpaceHeight={height} activeTool={tool} activeColor={penColor} activeWidth={penWidth} onSaveDrawData={ink=>change({ink})}/></div><FloatingPenToolbar /></>}
    {image&&entry.imageUrl&&<PracticeImage url={`${API_BASE.replace(/\/api\/?$/,'')}${entry.imageUrl}`} close={()=>setImage(false)} />}
  </section>;
}

function SetPractice({set,run,onExit}: {set:PracticeSet;run:SetRun;onExit:()=>void}) {
  const [index,setIndex]=useState(0),[drafts,setDrafts]=useState<Record<string,Draft>>({}),[review,setReview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState<SetRun|null>(null),[now,setNow]=useState(Date.now());
  const entered=useRef(Date.now()),draftRef=useRef(drafts),submission=useRef<Record<string,unknown>[]|null>(null),lock=useRef(false);
  draftRef.current=drafts;
  const entry=set.questions[index],draft=entry?(drafts[entry.id]||blank()):blank(),limit=set.settings.timeLimitMinutes?Date.parse(run.startedAt)+set.settings.timeLimitMinutes*60000:null;
  const remaining=limit===null?null:Math.max(0,Math.ceil((limit-now)/1000));
  const update=(id:string,patch:Partial<Draft>)=>setDrafts(previous=>({...previous,[id]:{...(previous[id]||blank()),...patch}}));
  const recordTime=()=>{if(entry&&!review){const current=draftRef.current[entry.id]||blank();update(entry.id,{durationMs:current.durationMs+Math.max(0,Date.now()-entered.current)});entered.current=Date.now();}};
  const navigate=(next:number)=>{recordTime();const target=set.questions[next];if(!review&&target){const prior=draftRef.current[target.id];update(target.id,{revisits:prior?prior.revisits+1:0});}setIndex(next);entered.current=Date.now();};
  const beginReview=()=>{recordTime();setReview(true);setIndex(0);};
  useEffect(()=>{if(review||limit===null)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[review,limit]);
  useEffect(()=>{if(remaining===0&&!review)beginReview();},[remaining,review]);
  const skipped=(q:SetEntry,d:Draft)=>automatic(q)?!d.answer||d.answer.kind==='choice'&&!d.answer.optionIds.length:!d.answer&&!d.ink?.strokes.length&&!d.selfResult;
  const finish=async()=>{
    if(lock.current)return;setError('');
    if(set.questions.some(q=>{const d=drafts[q.id]||blank();return !automatic(q)&&!skipped(q,d)&&!d.selfResult;})){setError('請先為非選擇題確認答對、答錯或略過。');return;}
    lock.current=true;setBusy(true);
    try{
      if(!submission.current)submission.current=set.questions.map(q=>{const d=drafts[q.id]||blank();return {id:crypto.randomUUID(),runId:run.id,entryId:q.id,answer:d.answer,selfResult:d.selfResult,skipped:skipped(q,d),durationMs:d.durationMs,revisits:d.revisits,answerChanges:d.changes,usedOriginalImage:d.usedOriginalImage,answeredAt:new Date().toISOString(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone};});
      for(const response of submission.current)await api(`/${set.id}/attempts`,'POST',response);
      const result=await api<SetRun>(`/${set.id}/runs/${run.id}/complete`,'POST');setDone(result);
    }catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  };
  if(done)return <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-5"><h2 className="text-lg font-semibold">練習完成</h2><div className="grid grid-cols-3 gap-2 text-center text-sm">{[['答對',done.summary?.correct],['答錯',done.summary?.incorrect],['略過',done.summary?.skipped]].map(([label,count])=><div key={label} className="rounded-xl bg-page-bg p-3"><p className="text-text-muted">{label}</p><strong className="text-2xl tabular-nums">{count}</strong></div>)}</div>{done.responses?.map((r,i)=><div key={r.id} className="flex gap-3 border-b border-border-subtle py-2 text-sm"><span>第 {i+1} 題</span><span className={r.result==='correct'?'text-status-resolved':r.result==='incorrect'?'text-status-eraser':'text-text-muted'}>{r.result==='correct'?'答對':r.result==='incorrect'?'答錯':'略過'}</span><span className="ml-auto text-text-muted">{Math.round(r.durationMs/1000)} 秒</span></div>)}<button className={primary} onClick={onExit}>返回題組</button></section>;
  if(!entry)return <p>題組目前沒有可用題目。</p>;
  let autoResult:string|undefined;if(review&&automatic(entry)&&draft.answer){try{autoResult=gradePractice(entry.content,draft.answer).result;}catch{}}
  return <div className="space-y-4 pb-20"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{set.title}</h2><span className="text-sm text-text-muted">{review?'核對答案':`第 ${index+1}／${set.questions.length} 題`}{remaining!==null&&!review&&` · ${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`}</span><button className={button} disabled={busy} onClick={onExit}>離開練習</button></div>
    <div className="flex flex-wrap gap-1.5">{set.questions.map((q,i)=><button key={q.id} disabled={busy||!!submission.current} aria-current={i===index?'step':undefined} className={'size-10 rounded-xl border border-border-subtle text-xs '+(i===index?'bg-primary/15 text-primary':drafts[q.id]?.answer?'bg-status-resolved/10':'bg-surface')} onClick={()=>navigate(i)}>{i+1}</button>)}</div>
    <SetQuestion key={entry.id} entry={entry} draft={draft} change={patch=>{if(!submission.current)update(entry.id,patch);}} review={review} showTags={!set.settings.hideTags} showAnswer={!set.settings.hideAnswers} showHints={!set.settings.hideHints}/>
    {autoResult&&<p className={autoResult==='correct'?'text-status-resolved':'text-status-eraser'}>{autoResult==='correct'?'答對':'答錯'}</p>}
    {error&&<p role="alert" className="text-status-eraser text-sm">{error}</p>}
    <div className="sticky bottom-16 md:bottom-2 z-10 grid grid-cols-3 gap-2 rounded-2xl border border-border-subtle bg-surface p-2"><button className={button} disabled={index===0||busy||!!submission.current} onClick={()=>navigate(index-1)}>上一題</button><button className={button} disabled={index===set.questions.length-1||busy||!!submission.current} onClick={()=>navigate(index+1)}>下一題</button><button className={primary} disabled={busy} onClick={()=>review?void finish():beginReview()}>{busy?'儲存中…':review?submission.current?'重試儲存':'確認提交':'核對答案'}</button></div>
  </div>;
}

export function PracticeSetView(){
  const uid=useStore(s=>s.currentUser?.id),tree=useStore(s=>s.taxonomies),[params]=useSearchParams();
  const [items,setItems]=useState<PracticeSetSummary[]>([]),[cursor,setCursor]=useState<string|null>(null),[subject,setSubject]=useState(params.get('subject')||''),[title,setTitle]=useState(''),[count,setCount]=useState(5),[difficulty,setDifficulty]=useState<'easy'|'medium'|'hard'>('medium'),[minutes,setMinutes]=useState(''),[instructions,setInstructions]=useState(''),[questionIds,setQuestionIds]=useState(params.get('questions')||''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[active,setActive]=useState<{set:PracticeSet;run:SetRun}|null>(null);
  const generationId=useRef<string|null>(null),locked=useRef(false);
  const [weaknessIds,setWeaknessIds]=useState(params.get('weaknesses')||'');
  const [topic,setTopic]=useState('');
  const units=flattenTopics(tree.find(node=>node.id===subject)?.children||[]);
  const changeSubject=(next:string)=>{setSubject(next);setTopic('');setQuestionIds('');setWeaknessIds('');generationId.current=null;};
  const load=async(next?:string)=>{const page=await api<{items:PracticeSetSummary[];nextCursor:string|null}>(`?limit=30${next?'&cursor='+encodeURIComponent(next):''}`);setItems(old=>next?[...old,...page.items]:page.items);setCursor(page.nextCursor);};
  useEffect(()=>{if(uid)void load().catch(e=>setError(e.message));},[uid]);
  const run=async(action:()=>Promise<void>)=>{if(locked.current)return;locked.current=true;setBusy(true);setError('');try{await action();}catch(e){setError((e as Error).message);}finally{setBusy(false);locked.current=false;}};
  const start=async(id:string)=>{const set=await api<PracticeSet>(`/${id}`);if(!set.questions.length)throw Error('題組沒有可用題目');const run=await api<SetRun>(`/${id}/runs`,'POST',{id:crypto.randomUUID()});setActive({set,run});};
  const generate=()=>void run(async()=>{const set=await api<PracticeSet>('/generate','POST',{id:generationId.current??(generationId.current=crypto.randomUUID()),subjectId:subject,topicId:topic||undefined,title:title.trim()||`${tree.find(t=>t.id===subject)?.label||'科目'} AI 練習`,count,difficulty,instructions,questionIds:questionIds.split(',').map(s=>s.trim()).filter(Boolean).slice(0,10),weaknessIds:weaknessIds.split(',').map(s=>s.trim()).filter(Boolean).slice(0,12),settings:{timeLimitMinutes:minutes?Number(minutes):null,hideTags:true,hideAnswers:true,hideHints:true}});await load();await start(set.id);generationId.current=null;});
  if(!uid)return <p className="p-5">請先登入以使用練習題組。</p>;
  return <div className="mx-auto max-w-5xl space-y-5 pb-8 text-text-main"><header className="flex flex-wrap items-center gap-3"><h1 className="mr-auto text-xl font-semibold">練習題組</h1>{!active&&<Link className={button} to="/practice">原題練習</Link>}</header>
    {active?<SetPractice key={active.run.id} {...active} onExit={()=>{setActive(null);void load().catch(e=>setError(e.message));}}/>:<>
      <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-5"><h2 className="font-semibold">AI 生成練習</h2><fieldset disabled={busy} className="space-y-4" onChange={()=>{generationId.current=null;}}><div className="grid grid-cols-2 sm:grid-cols-4 gap-3"><label className="text-sm">科目<select className={field} value={subject} onChange={e=>changeSubject(e.target.value)}><option value="">選擇科目</option>{tree.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label><label className="text-sm">題數<select className={field} value={count} onChange={e=>setCount(Number(e.target.value))}>{[3,5,10].map(n=><option key={n}>{n}</option>)}</select></label><label className="text-sm">難度<select className={field} value={difficulty} onChange={e=>setDifficulty(e.target.value as typeof difficulty)}><option value="easy">基礎</option><option value="medium">一般</option><option value="hard">進階</option></select></label><label className="text-sm">時間（分鐘）<input className={field} type="number" min={1} max={600} value={minutes} onChange={e=>setMinutes(e.target.value)} placeholder="不限"/></label></div>
      {!!units.length&&<label className="block text-sm">單元<select className={field} value={topic} onChange={e=>setTopic(e.target.value)}><option value="">全科混合</option>{units.map(node=><option key={node.id} value={node.id}>{node.label}</option>)}</select></label>}
      <label className="text-sm block">題組名稱<input className={field} value={title} onChange={e=>setTitle(e.target.value)} maxLength={160} placeholder="例如：今日數學混合練習"/></label><label className="text-sm block">出題方向（選填）<textarea className={field} rows={3} value={instructions} onChange={e=>setInstructions(e.target.value)} maxLength={2000} placeholder="例如：結合指對數和不等式，著重參數條件"/></label>{questionIds&&<p className="text-sm text-text-muted">已帶入 {questionIds.split(',').length} 道參考原題　<button className="underline" onClick={()=>setQuestionIds('')}>清除</button></p>}
      {weaknessIds&&<p className="text-sm text-text-muted">已帶入 {weaknessIds.split(',').length} 個弱點　<button className="underline" onClick={()=>{setWeaknessIds('');generationId.current=null;}}>清除</button></p>}
      <button className={primary} disabled={busy||!subject||!!minutes&&(Number(minutes)<1||Number(minutes)>600)} onClick={generate}>{busy?'處理中…':'生成題組'}</button></fieldset></section>
      <section className="space-y-3"><h2 className="font-semibold">我的題組</h2>{items.length===0&&!busy&&<p className="text-sm text-text-muted">尚未建立練習題組。</p>}{items.map(set=><div key={set.id} className="flex items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-4"><div className="min-w-0 flex-1"><h3 className="font-medium truncate">{set.title}</h3><p className="text-xs text-text-muted mt-1">{tree.find(t=>t.id===set.subjectId)?.label||set.subjectId} · {set.questionCount} 題{set.settings.timeLimitMinutes?` · ${set.settings.timeLimitMinutes} 分鐘`:''}</p>{set.lastCompletedAt&&<p className="text-xs text-text-muted">最近完成 {new Date(set.lastCompletedAt).toLocaleDateString()}</p>}</div><button className={button} disabled={busy} onClick={()=>void run(()=>start(set.id))}>開始練習</button></div>)}{cursor&&<button className={button} disabled={busy} onClick={()=>void run(()=>load(cursor))}>載入更多</button>}</section>
    </>}{error&&<p role="alert" className="text-status-eraser text-sm">{error}</p>}</div>;
}
