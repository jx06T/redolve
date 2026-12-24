import { useEffect, useRef, useState } from 'react';
import type { DrawData } from '../types';
import { displayAnswer } from '../types/learning';
import type { SetEntry } from '../types/practiceSet';
import type { RunEvent, RunReview, RunSnapshot } from '../types/practiceRunHistory';
import { requestPracticeSet as api } from '../services/practiceSetService';
import { SharingApiError } from '../services/sharingApi';
import { DrawCanvas } from './DrawCanvas';
import { RichText } from './RichText';

const button='min-h-11 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm disabled:opacity-50';
const reasons={time:'定時留存',leave:'離題',erase:'擦除前',clear:'清空前',submit:'交卷',timeout:'時間到'};
const eventNames={enter:'進題',leave:'離題',firstStroke:'落筆',answer:'答案變更',background:'離開前景',foreground:'回到前景'};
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
      <span>第 {positions.get(event.entryId)??'—'} 題 · {eventNames[event.kind]}{event.verified===false?' · 未驗證':''}</span>
      <span className="text-text-muted">累計 {time(event.progress.durationMs)}</span>
    </li>)}</ol>
    {busy&&<p className="text-text-muted" role="status">載入時間軸…</p>}
    {!busy&&!error&&!items.length&&<p className="text-text-muted">目前沒有已同步的事件。</p>}
    {error&&<p role="alert" className="text-status-eraser">{error}</p>}
    {(cursor||error)&&<button className={button} disabled={busy} onClick={()=>void load(cursor??undefined)}>{error?'重試':'更多事件'}</button>}
  </section>;
}

export function PracticeRunReview({path,label}: {path:string;label:string}) {
  const [version,setVersion]=useState<number|null>(null),[value,setValue]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [newVersion,setNewVersion]=useState<RunReview|null>(null);
  const scope=useRef<AbortController|null>(null);
  function read() {
    scope.current?.abort();
    const controller=new AbortController();
    scope.current=controller;
    setMessage('');setBusy(true);
    void api<RunReview>(path,'GET',undefined,controller.signal).then(review=>{
      setVersion(review.version);setValue(review.reflection??'');
    }).catch(e=>{if(!controller.signal.aborted)setMessage(e.message);}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  }
  useEffect(()=>{read();return()=>scope.current?.abort();},[path]);
  async function save(remove=false) {
    if(version===null||busy)return;
    setBusy(true);setMessage('');setNewVersion(null);
    const signal=scope.current?.signal;
    try{
      const saved=await api<RunReview>(path,remove?'DELETE':'PUT',remove?undefined:{reflection:value},signal,
        version?{'If-Match':`"${version}"`}:{'If-None-Match':'*'});
      setVersion(saved.version);setMessage(remove?'已刪除':'已儲存');
      if(remove)setValue('');
    }catch(e){
      if(signal?.aborted)return;
      setMessage((e as Error).message);
      if(e instanceof SharingApiError&&e.status===412){
        try{setNewVersion(await api<RunReview>(path,'GET',undefined,signal));}catch{/* Keep the edited text so the user can retry. */}
      }
    }finally{if(!signal?.aborted)setBusy(false);}
  }
  return <section className="space-y-2 rounded-xl bg-page-bg p-3">
    <label className="block">{label}<textarea rows={4} maxLength={16000} value={value} onChange={e=>setValue(e.target.value)}
      className="mt-2 block w-full rounded-xl border border-border-subtle bg-surface p-3" disabled={version===null||busy}/></label>
    {newVersion&&<div className="space-y-2"><p className="text-text-muted">伺服器上的版本</p>
      <RichText text={newVersion.reflection||'已刪除'} />
      <button className={button} onClick={()=>{setVersion(newVersion.version);setNewVersion(null);setMessage('已保留編輯中的文字，可再次儲存');}}>保留我的文字並選用新版號</button>
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      <button className={button} disabled={busy||version===null||!value.trim()||!!newVersion} onClick={()=>void save()}>儲存檢討</button>
      <button className={button} disabled={busy||!version||!!newVersion} onClick={()=>void save(true)}>刪除檢討</button>
      {version===null&&message&&<button className={button} onClick={read}>重試</button>}
      <span className="text-xs text-text-muted" role="status">{busy?'處理中…':message}</span>
    </div>
  </section>;
}

export function PracticeRunEntryHistory({path,question,revealed}: {path:string;question:SetEntry;revealed:boolean}) {
  const [snapshots,setSnapshots]=useState<RunSnapshot[]>([]),[snapshotCursor,setSnapshotCursor]=useState<string|null>(null);
  const [events,setEvents]=useState<RunEvent[]>([]),[eventCursor,setEventCursor]=useState<string|null>(null);
  const [selected,setSelected]=useState<RunSnapshot|null>(null),[ink,setInk]=useState<DrawData|null>(null);
  const [loading,setLoading]=useState(true),[error,setError]=useState('');
  const [reviewOpen,setReviewOpen]=useState(false);
  const scope=useRef<AbortController|null>(null), inkRequest=useRef<AbortController|null>(null);
  const entryPath=`${path}/entries/${encodeURIComponent(question.id)}`;
  const eventPath=`${path}/events?entryId=${encodeURIComponent(question.id)}`;
  async function load() {
    scope.current?.abort();inkRequest.current?.abort();
    const controller=new AbortController();scope.current=controller;
    setLoading(true);setError('');setSelected(null);setInk(null);
    try{
      const [drafts,timeline]=await Promise.all([
        api<HistoryPage<RunSnapshot>>(entryPath+'/snapshots','GET',undefined,controller.signal),
        api<HistoryPage<RunEvent>>(eventPath,'GET',undefined,controller.signal),
      ]);
      setSnapshots(drafts.items);setSnapshotCursor(drafts.nextCursor);
      setEvents(timeline.items);setEventCursor(timeline.nextCursor);
    }catch(e){if(!controller.signal.aborted)setError((e as Error).message);}
    finally{if(!controller.signal.aborted)setLoading(false);}
  }
  useEffect(()=>{void load();return()=>{scope.current?.abort();inkRequest.current?.abort();};},[entryPath]);
  async function page(kind:'snapshots'|'events') {
    setLoading(true);setError('');
    const signal=scope.current?.signal;
    try {
      if(kind==='snapshots'&&snapshotCursor){
        const next=await api<HistoryPage<RunSnapshot>>(entryPath+'/snapshots?cursor='+encodeURIComponent(snapshotCursor),'GET',undefined,signal);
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
  return <section className="space-y-4 border-t border-border-subtle pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium">本次草稿與答案變更</h3>
      <button className={button} onClick={()=>void load()} disabled={loading}>重新載入</button></div>
    {loading&&<p className="text-text-muted" role="status">載入歷程…</p>}
    {error&&<p className="text-status-eraser" role="alert">{error}</p>}
    {!loading&&!error&&!snapshots.length&&<p className="text-text-muted">目前沒有留存的草稿。</p>}
    <div className="flex flex-wrap gap-2">{snapshots.map(snapshot=><button key={snapshot.snapshotId} className={button}
      aria-pressed={selected?.snapshotId===snapshot.snapshotId} onClick={()=>void open(snapshot)}>
      {time(snapshot.activeMs)} · {reasons[snapshot.reason]}{snapshot.verified?'':' · 未驗證'}
    </button>)}{snapshotCursor&&<button className={button} disabled={loading} onClick={()=>void page('snapshots')}>更多草稿</button>}</div>
    {selected&&(selected.digest?ink?<div key={selected.snapshotId} className="overflow-auto rounded-xl border border-border-subtle bg-page-bg">
      <div className="relative" style={{height:ink.calcSpaceHeight??360}}><DrawCanvas initialDrawData={ink} calcSpaceHeight={ink.calcSpaceHeight??360} readOnly/></div>
    </div>:!error&&<p role="status" className="text-text-muted">載入筆跡…</p>:<p className="text-text-muted">這個時間點的草稿是空白。</p>)}
    {!!events.length&&<details><summary className="cursor-pointer font-medium">作答時間軸</summary>
      <ol className="mt-2 space-y-1">{events.map(event=><li key={event.eventId} className="flex flex-wrap items-baseline gap-x-3 rounded-xl bg-page-bg px-3 py-2">
        <span className="tabular-nums text-text-muted">{time(event.progress.durationMs)}</span><span>{eventNames[event.kind]}{event.verified===false?' · 未驗證':''}</span>
        {event.kind==='answer'&&<RichText inline text={event.progress.answer?displayAnswer(event.progress.answer,question.content):'清空答案'} />}
      </li>)}</ol>
      {eventCursor&&<button className={button} disabled={loading} onClick={()=>void page('events')}>更多事件</button>}
    </details>}
    {revealed&&(reviewOpen?<PracticeRunReview path={entryPath+'/review'} label="我的逐題檢討"/>:
      <button className={button} onClick={()=>setReviewOpen(true)}>我的檢討</button>)}
  </section>;
}
