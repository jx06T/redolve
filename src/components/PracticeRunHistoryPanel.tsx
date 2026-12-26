import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { DrawData } from '../types';
import { displayAnswer } from '../types/learning';
import type { SetEntry } from '../types/practiceSet';
import { confidenceLabels, type RunEvent, type RunPhase, type RunReview, type RunSnapshot } from '../types/practiceRunHistory';
import { requestPracticeSet as api } from '../services/practiceSetService';
import { SharingApiError } from '../services/sharingApi';
import { PracticeWorksheet } from './PracticeWorksheet';
import { RichText } from './RichText';
import { downloadPracticeJson } from '../services/practiceRunExport';

const button='min-h-11 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm disabled:opacity-50';
const reasons={time:'定時留存',leave:'離題',erase:'擦除前',clear:'清空前',submit:'交卷',timeout:'時間到',manual:'手動保存'};
const eventNames={enter:'進題',leave:'離題',firstStroke:'落筆',answer:'答案變更',background:'離開前景',foreground:'回到前景',confidence:'信心標記'};
const phaseLabels:Record<RunPhase,string>={official:'正式作答',extension:'延長作答',review:'訂正'};
const time=(ms:number)=>`${Math.floor(ms/60_000)}:${String(Math.floor(ms/1000)%60).padStart(2,'0')}`;
type HistoryPage<T>={items:T[];nextCursor:string|null};

export function PracticeRunTimeline({path,questions}: {path:string;questions:SetEntry[]}) {
  const [items,setItems]=useState<(RunEvent&{receivedAt:string})[]>([]),[cursor,setCursor]=useState<string|null>(null);
  const [busy,setBusy]=useState(true),[error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  const positions=new Map(questions.map((question,index)=>[question.id,index+1]));
  async function load(next?:string) {
    request.current?.abort();
    const controller=new AbortController();request.current=controller;
    setBusy(true);setError('');
    try{
      const page=await api<HistoryPage<RunEvent&{receivedAt:string}>>(path+'/events'+(next?'?cursor='+encodeURIComponent(next):''),'GET',undefined,controller.signal);
      setItems(previous=>next?[...previous,...page.items]:page.items);setCursor(page.nextCursor);
    }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  useEffect(()=>{void load();return()=>request.current?.abort();},[path]);
  return <section className="space-y-2 rounded-xl bg-page-bg p-3 text-sm">
    <h3 className="font-medium">整卷作答時間軸</h3>
    <ol className="space-y-1">{items.map(event=><li key={event.eventId} className="flex flex-wrap gap-x-3">
      <time className="tabular-nums text-text-muted" dateTime={event.receivedAt}>{new Date(event.receivedAt).toLocaleTimeString()}</time>
      <span>第 {positions.get(event.entryId)??'—'} 題 · {event.phase==='extension'?'延長 · ':''}{eventNames[event.kind]}{event.verified===false?' · 未驗證':''}</span>
      <span className="text-text-muted">累計 {time(event.progress.durationMs)}</span>
    </li>)}</ol>
    {busy&&<p className="text-text-muted" role="status">載入時間軸…</p>}
    {!busy&&!error&&!items.length&&<p className="text-text-muted">目前沒有已同步的事件。</p>}
    {error&&<p role="alert" className="text-status-eraser">{error}</p>}
    {(cursor||error)&&<button className={button} disabled={busy} onClick={()=>void load(cursor??undefined)}>{error?'重試':'更多事件'}</button>}
  </section>;
}

export function PracticeRunReview({path,label,showCause=false,flushRef}: {
  path:string;label:string;showCause?:boolean;flushRef?:Ref<()=>Promise<boolean>>;
}) {
  const [version,setVersion]=useState<number|null>(null),[value,setValue]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [cause,setCause]=useState('');
  const [newVersion,setNewVersion]=useState<RunReview|null>(null);
  const [original,setOriginal]=useState<RunReview|null>(null);
  const dirty=!!original&&(value.trim()!==(original.reflection??'').trim()||showCause&&cause.trim()!==(original.cause??'').trim());
  const scope=useRef<AbortController|null>(null);
  function read() {
    scope.current?.abort();
    const controller=new AbortController();
    scope.current=controller;
    setMessage('');setBusy(true);setOriginal(null);setVersion(null);setValue('');setCause('');setNewVersion(null);
    void api<RunReview>(path,'GET',undefined,controller.signal).then(review=>{
      if(controller.signal.aborted)return;
      setOriginal(review);setVersion(review.version);setValue(review.reflection??'');setCause(review.cause??'');
    }).catch(e=>{if(!controller.signal.aborted)setMessage(e.message);}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  }
  useEffect(()=>{read();return()=>scope.current?.abort();},[path]);
  async function save(remove=false) {
    if(version===null||busy||newVersion)return false;
    if(!remove&&!value.trim()&&!cause.trim()){
      setMessage('要移除已儲存的內容，請使用刪除檢討。');
      return false;
    }
    setBusy(true);setMessage('');setNewVersion(null);
    const signal=scope.current?.signal;
    try{
      const saved=await api<RunReview>(path,remove?'DELETE':'PUT',remove?undefined:{reflection:value,...(showCause?{cause}:{})},signal,
        version?{'If-Match':`"${version}"`}:{'If-None-Match':'*'});
      if(signal?.aborted)return false;
      setOriginal(saved);setVersion(saved.version);setMessage(remove?'已刪除':'已儲存');
      setValue(saved.reflection??'');setCause(saved.cause??'');
      return true;
    }catch(e){
      if(signal?.aborted)return false;
      setMessage((e as Error).message);
      if(e instanceof SharingApiError&&e.status===412){
        try{setNewVersion(await api<RunReview>(path,'GET',undefined,signal));}catch{/* Keep the edited text so the user can retry. */}
      }
      return false;
    }finally{if(!signal?.aborted)setBusy(false);}
  }
  useImperativeHandle(flushRef,()=>async()=>!dirty||save());
  return <section className="space-y-2 rounded-xl bg-page-bg p-3">
    <label className="block">{label}<textarea rows={flushRef?2:4} maxLength={16000} value={value}
      placeholder={flushRef?'這題卡在哪一步？下次怎麼檢查？（選填）':undefined}
      onChange={e=>{setValue(e.target.value);setMessage('');}}
      className="mt-2 block w-full rounded-xl border border-border-subtle bg-surface p-3" disabled={version===null||busy}/></label>
    {showCause&&<label className="block">為何卡住（選填）<textarea rows={2} maxLength={2000} value={cause} onChange={e=>{setCause(e.target.value);setMessage('');}}
      className="mt-2 block w-full rounded-xl border border-border-subtle bg-surface p-3" disabled={version===null||busy}/></label>}
    {newVersion&&<div className="space-y-2"><p className="text-text-muted">伺服器上的版本</p>
      <RichText text={newVersion.reflection||'已刪除'} />
      {newVersion.cause&&<RichText text={newVersion.cause}/>}
      <button className={button} onClick={()=>{setVersion(newVersion.version);setNewVersion(null);setMessage('已保留編輯中的文字，可再次儲存');}}>保留我的文字並選用新版號</button>
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      {!flushRef&&<button className={button} disabled={busy||version===null||(!value.trim()&&!cause.trim())||!!newVersion} onClick={()=>void save()}>儲存檢討</button>}
      {!!version&&(!flushRef||!value.trim())&&<button className={button} disabled={busy||!!newVersion} onClick={()=>void save(true)}>刪除檢討</button>}
      {version===null&&message&&<button className={button} onClick={read}>重試</button>}
      <span className="text-xs text-text-muted" role="status">{busy?'處理中…':message||(flushRef&&dirty?'切題或提交時自動儲存':'')}</span>
    </div>
  </section>;
}

function CorrectionSnapshot({path,question,initial,onSave,onCancel}: {path:string;question:SetEntry;initial:DrawData|null;onSave:()=>void;onCancel:()=>void}) {
  const [ink,setInk]=useState<DrawData|null>(initial);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const started=useRef(performance.now());
  const request=useRef<{id:string;ink:DrawData;activeMs:number;capturedAt:string}|null>(null);
  async function save(){
    if(busy||!ink?.strokes.length)return;
    const {id,...snapshot}=request.current??(request.current={id:crypto.randomUUID(),ink,activeMs:Math.round(performance.now()-started.current),capturedAt:new Date().toISOString()});
    setBusy(true);setError('');
    try{await api(`${path}/snapshots/${id}`,'PUT',{...snapshot,reason:'manual',phase:'review'});onSave();}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <section className="space-y-2">
    <PracticeWorksheet label="訂正草稿" content={question.content} draft={{answer:null,ink:ink??undefined}} readOnly={busy}
      onInk={data=>{request.current=null;setInk(data);}} />
    {error&&<p role="alert" className="text-status-eraser">{error}</p>}
    <div className="flex flex-wrap gap-2"><button className={button} type="button" onClick={()=>void save()} disabled={busy||!ink?.strokes.length}>保存訂正快照</button>
      <button className={button} type="button" onClick={onCancel} disabled={busy}>取消</button></div>
  </section>;
}

export function PracticeRunEntryHistory({path,question,revealed,hasExtension,blankAnswer}: {path:string;question:SetEntry;revealed:boolean;hasExtension:boolean;blankAnswer:boolean}) {
  const [snapshots,setSnapshots]=useState<RunSnapshot[]>([]),[snapshotCursor,setSnapshotCursor]=useState<string|null>(null);
  const [events,setEvents]=useState<RunEvent[]>([]),[eventCursor,setEventCursor]=useState<string|null>(null);
  const [selected,setSelected]=useState<RunSnapshot|null>(null),[ink,setInk]=useState<DrawData|null>(null);
  const [loading,setLoading]=useState(true),[error,setError]=useState('');
  const [reviewOpen,setReviewOpen]=useState(false);
  const [phase,setPhase]=useState<RunPhase>('official'),[editingCorrection,setEditingCorrection]=useState(false);
  const scope=useRef<AbortController|null>(null), inkRequest=useRef<AbortController|null>(null);
  const entryPath=`${path}/entries/${encodeURIComponent(question.id)}`;
  const eventPath=`${path}/events?entryId=${encodeURIComponent(question.id)}`;
  const snapshotPath=`${entryPath}/snapshots?phase=${phase}`;
  async function load() {
    scope.current?.abort();inkRequest.current?.abort();
    const controller=new AbortController();scope.current=controller;
    setLoading(true);setError('');setSelected(null);setInk(null);
    try{
      const [drafts,timeline]=await Promise.all([
        api<HistoryPage<RunSnapshot>>(snapshotPath,'GET',undefined,controller.signal),
        api<HistoryPage<RunEvent>>(eventPath,'GET',undefined,controller.signal),
      ]);
      setSnapshots(drafts.items);setSnapshotCursor(drafts.nextCursor);
      setEvents(timeline.items);setEventCursor(timeline.nextCursor);
    }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
    finally{if(!controller.signal.aborted)setLoading(false);}
  }
  useEffect(()=>{void load();return()=>{scope.current?.abort();inkRequest.current?.abort();};},[snapshotPath]);
  async function page(kind:'snapshots'|'events') {
    setLoading(true);setError('');
    const signal=scope.current?.signal;
    try {
      if(kind==='snapshots'&&snapshotCursor){
        const next=await api<HistoryPage<RunSnapshot>>(snapshotPath+'&cursor='+encodeURIComponent(snapshotCursor),'GET',undefined,signal);
        setSnapshots(old=>[...old,...next.items]);setSnapshotCursor(next.nextCursor);
      }
      if(kind==='events'&&eventCursor){
        const next=await api<HistoryPage<RunEvent>>(eventPath+'&cursor='+encodeURIComponent(eventCursor),'GET',undefined,signal);
        setEvents(old=>[...old,...next.items]);setEventCursor(next.nextCursor);
      }
    }catch(e){if(!signal?.aborted)setError((e as Error).message);}
    finally{if(!signal?.aborted)setLoading(false);}
  }
  async function open(snapshot:RunSnapshot) {
    inkRequest.current?.abort();
    const controller=new AbortController();inkRequest.current=controller;
    setSelected(snapshot);setInk(null);setError('');
    if(!snapshot.digest)return;
    try{setInk(await api<DrawData>(entryPath+'/assets/'+snapshot.digest,'GET',undefined,controller.signal));}
    catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
  }
  const phaseOptions:RunPhase[]=['official',...(hasExtension?['extension' as const]:[]),...(revealed?['review' as const]:[])];
  const phaseEvents=events.filter(event=>(event.phase??'official')===phase);
  return <section className="space-y-4 border-t border-border-subtle pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">本次草稿與答案變更</h3>
      <button className={button} onClick={()=>void load()} disabled={loading||editingCorrection}>重新載入</button></div>
    {phaseOptions.length>1&&<div className="flex flex-wrap gap-2" aria-label="草稿階段">{phaseOptions.map(option=>
      <button key={option} className={button+(option===phase?' bg-primary/10 text-primary':'')} type="button" aria-pressed={phase===option}
        disabled={editingCorrection} onClick={()=>setPhase(option)}>{phaseLabels[option]}</button>)}</div>}
    {loading&&<p className="text-text-muted" role="status">載入歷程…</p>}
    {error&&<p className="text-status-eraser" role="alert">{error}</p>}
    {!loading&&!error&&!snapshots.length&&<p className="text-text-muted">目前沒有留存的草稿。</p>}
    {phase==='official'&&blankAnswer&&snapshots.some(snapshot=>snapshot.digest)&&<p className="text-sm text-text-muted">正式作答有草稿，答案欄留白。</p>}
    {!editingCorrection&&<div className="flex flex-wrap gap-2">{snapshots.map(snapshot=><button key={snapshot.snapshotId} className={button}
      aria-pressed={selected?.snapshotId===snapshot.snapshotId} onClick={()=>void open(snapshot)}>
      {phase==='review'?new Date(snapshot.capturedAt).toLocaleString():time(snapshot.activeMs)} · {reasons[snapshot.reason]}{snapshot.verified?'':' · 未驗證'}
    </button>)}{snapshotCursor&&<button className={button} disabled={loading} onClick={()=>void page('snapshots')}>更多草稿</button>}</div>}
    {!editingCorrection&&selected&&(selected.digest?ink?<div key={selected.snapshotId} className="space-y-2">
      <PracticeWorksheet label="草稿快照" content={question.content} draft={{answer:null,ink}} readOnly />
      <button className={button} type="button" onClick={()=>downloadPracticeJson(`redolve-${phase}-${selected.snapshotId}`,{entryId:question.id,snapshot:selected,ink})}>匯出這份快照</button>
    </div>:!error&&<p role="status" className="text-text-muted">載入筆跡…</p>:<p className="text-text-muted">這個時間點的草稿是空白。</p>)}
    {phase==='review'&&revealed&&(editingCorrection?<CorrectionSnapshot question={question} path={entryPath} initial={ink} onCancel={()=>setEditingCorrection(false)}
      onSave={()=>{setEditingCorrection(false);void load();}}/>:
      <button type="button" className={button} onClick={()=>setEditingCorrection(true)}>{ink?'接續這份訂正稿':'新增訂正快照'}</button>)}
    {phase!=='review'&&(!!phaseEvents.length||eventCursor)&&<details><summary className="cursor-pointer font-medium">作答時間軸</summary>
      <ol className="mt-2 space-y-1">{phaseEvents.map(event=><li key={event.eventId} className="flex flex-wrap items-baseline gap-x-3 rounded-xl bg-page-bg px-3 py-2">
        <span className="tabular-nums text-text-muted">{time(event.progress.durationMs)}</span><span>{eventNames[event.kind]}{event.verified===false?' · 未驗證':''}</span>
        {event.kind==='answer'&&<RichText inline text={event.progress.answer?displayAnswer(event.progress.answer,question.content):'清空答案'} />}
        {event.kind==='confidence'&&<span>{event.progress.confidence?confidenceLabels[event.progress.confidence]:'已清除'}</span>}
      </li>)}</ol>
      {eventCursor&&<button className={button} disabled={loading} onClick={()=>void page('events')}>更多事件</button>}
    </details>}
    {revealed&&(reviewOpen?<PracticeRunReview path={entryPath+'/review'} label="我的逐題檢討" showCause/>:
      <button className={button} onClick={()=>setReviewOpen(true)}>我的檢討</button>)}
  </section>;
}
