import { useEffect, useRef, useState } from 'react';
import { inkDigest, runPath, storeRunDraft, syncRunHistory, toOfficial, type RunDraft, type SnapshotJob } from '../services/practiceRunJournal';
import type { PracticeSet, SetRun } from '../types/practiceSet';
import type { OfficialAnswer, RunEvent, RunHistoryState, SnapshotReason } from '../types/practiceRunHistory';
import { requestPracticeSet as api } from '../services/practiceSetService';

export const blankRunDraft = ():RunDraft => ({answer:null,revisits:0,answerChanges:0,durationMs:0,usedOriginalImage:false,answeredAt:null});
const thresholds = [60_000,180_000,300_000,480_000,720_000];
const nextCheckpoint = (last:number) => thresholds.find(ms=>ms>last) ?? last+300_000;
type SyncStatus = 'saved' | 'pending' | 'failed';

export function usePracticeRunJournal(uid:string,setId:string,run:SetRun,initial:Record<string,RunDraft>,entryId:string|undefined,paused:boolean,phase:'official'|'extension'='official') {
  const [drafts,setDrafts]=useState(initial);
  const draftRef=useRef(initial);
  const [syncStatus,setSyncStatus]=useState<SyncStatus>('saved');
  const [localError,setLocalError]=useState('');
  const session=useRef<string|null>(null);
  const sequence=useRef(0);
  const lastTick=useRef(performance.now());
  const syncRef=useRef<Promise<void>|null>(null);
  const latestWrites=useRef(new Map<string,Promise<unknown>>());
  const unsaved=useRef(new Map<string,()=>void>());
  const textEvent=useRef<{entryId:string; timer:ReturnType<typeof setTimeout>}|null>(null);
  const committedAnswers=useRef(new Map(Object.entries(initial).map(([id,d])=>[id,JSON.stringify(d.answer)])));
  const enabled=Boolean(run.history);
  const limit=phase==='official'&&run.history?.deadlineAt?Date.parse(run.history.deadlineAt):null;
  const path=runPath(setId,run.id);

  function save(id:string,draft:RunDraft,event?:RunEvent,snapshot?:SnapshotJob) {
    if(!enabled)return;
    const writeKey=event?.eventId??snapshot?.snapshotId??id;
    setSyncStatus('pending');
    const retry=()=>save(id,get(id),event,snapshot);
    const request=storeRunDraft(uid,setId,run.id,id,draft,event,snapshot,phase);
    latestWrites.current.set(writeKey,request);
    void request.then(()=>{
      if(latestWrites.current.get(writeKey)!==request)return;
      unsaved.current.delete(writeKey);
      if(!unsaved.current.size)setLocalError('');
    },()=>{
      if(latestWrites.current.get(writeKey)!==request)return;
      unsaved.current.set(writeKey,retry);
      setLocalError('無法儲存到本機');
      setSyncStatus('failed');
    }).finally(()=>{if(latestWrites.current.get(writeKey)===request)latestWrites.current.delete(writeKey);});
  }
  function sync(signal?:AbortSignal) {
    if(!enabled||phase==='extension'||!navigator.onLine)return;
    if(syncRef.current)return;
    const task=syncRunHistory(uid,run.id,signal).then(empty=>{
      if(!signal?.aborted)setSyncStatus(unsaved.current.size?'failed':empty?'saved':'pending');
    }).catch(()=>{if(!signal?.aborted)setSyncStatus('failed');});
    syncRef.current=task;
    void task.finally(()=>{if(syncRef.current===task)syncRef.current=null;});
  }
  const retry=()=>{for(const save of unsaved.current.values())save(); sync();};

  function replace(id:string,draft:RunDraft) {
    draftRef.current={...draftRef.current,[id]:draft};
    setDrafts(draftRef.current);
  }
  function get(id:string) { return draftRef.current[id]??blankRunDraft(); }
  function tick(id:string) {
    const now=performance.now(), elapsed=Math.round(now-lastTick.current);
    lastTick.current=now;
    const draft=get(id);
    if(paused||limit!==null&&Date.now()>=limit)return draft;
    return {...draft,durationMs:Math.min(86_400_000,draft.durationMs+Math.max(0,elapsed))};
  }
  function event(id:string,kind:RunEvent['kind'],draft:RunDraft):RunEvent {
    return {entryId:id,kind,eventId:crypto.randomUUID(),occurredAt:new Date().toISOString(),
      deviceSession:session.current??(session.current=crypto.randomUUID()),sequence:sequence.current++,progress:toOfficial(draft),
      ...(phase==='extension'?{phase}:{})};
  }
  function update(id:string,patch:Partial<RunDraft>, record?:RunEvent['kind']) {
    const draft={...get(id),...patch};
    replace(id,draft);
    save(id,draft,record?event(id,record,draft):undefined);
    return draft;
  }
  function commitAnswer(id:string) {
    if(textEvent.current?.entryId===id){clearTimeout(textEvent.current.timer);textEvent.current=null;}
    const draft=get(id), serialized=JSON.stringify(draft.answer);
    if(serialized===(committedAnswers.current.get(id)??'null'))return;
    committedAnswers.current.set(id,serialized);
    const current=entryId===id&&!document.hidden?tick(id):draft;
    update(id,{...current,answerChanges:draft.answerChanges+1,answeredAt:draft.answeredAt??new Date().toISOString()},'answer');
    sync();
  }
  function changeAnswer(id:string,answer:RunDraft['answer'],mode:'immediate'|'settle'|'compose') {
    update(id,{answer});
    if(textEvent.current)clearTimeout(textEvent.current.timer);
    textEvent.current=null;
    if(mode==='immediate')commitAnswer(id);
    if(mode==='settle')textEvent.current={entryId:id,timer:setTimeout(()=>commitAnswer(id),800)};
  }
  function capture(id:string,reason:SnapshotReason,current=get(id),activeMs=current.durationMs,extraEvent?:RunEvent['kind']) {
    const snapshot:SnapshotJob={entryId:id,snapshotId:crypto.randomUUID(),activeMs,capturedAt:new Date().toISOString(),
      reason,ink:current.ink?.strokes.length?current.ink:null,...(phase==='extension'?{phase}:{})};
    if(enabled)save(id,current,extraEvent?event(id,extraEvent,current):undefined,snapshot);
    return snapshot;
  }
  function leave(id:string) {
    commitAnswer(id);
    const draft=document.hidden?get(id):tick(id);
    replace(id,draft);
    capture(id,'leave',draft,draft.durationMs,'leave');
    sync();
  }
  function enter(id:string) {
    lastTick.current=performance.now();
    const draft=get(id);
    update(id,{revisits:draftRef.current[id]?draft.revisits+1:0},'enter');
  }
  function updateInk(id:string,ink:RunDraft['ink'],erased=false) {
    const previous=get(id);
    if(erased&&previous.ink?.strokes.length){
      const timed=document.hidden?previous:tick(id);
      capture(id,'erase',timed);
      update(id,{...timed,ink});
      return;
    }
    update(id,{ink},!previous.ink?.strokes.length&&ink?.strokes.length?'firstStroke':undefined);
  }
  function clearInk(id:string,ink:RunDraft['ink']) {
    const timed=document.hidden?get(id):tick(id);
    capture(id,'clear',timed);
    update(id,{...timed,ink});
  }

  useEffect(()=>{
    if(!enabled||phase==='extension')return;
    const controller=new AbortController();
    const flush=()=>sync(controller.signal);
    flush();
    const timer=setInterval(flush,4000);
    window.addEventListener('online',flush);
    return()=>{controller.abort();clearInterval(timer);window.removeEventListener('online',flush);};
  },[uid,run.id,enabled]);

  useEffect(()=>{
    lastTick.current=performance.now();
    if(!entryId||paused)return;
    const id=entryId;
    const clock=()=>{
      if(document.hidden)return;
      const draft=tick(id), threshold=nextCheckpoint(draft.checkpointMs??0);
      if(enabled&&draft.durationMs>=threshold){
        const checkpoint={...draft,checkpointMs:threshold};
        replace(id,checkpoint);
        capture(id,'time',checkpoint,threshold);
      }else{
        draftRef.current={...draftRef.current,[id]:draft};
        if(enabled&&Math.floor(draft.durationMs/5000)>Math.floor((draft.durationMs-1000)/5000))save(id,draft);
      }
    };
    const visible=()=>{
      if(document.hidden){
        const draft=tick(id);
        update(id,draft,'background');
        commitAnswer(id);
      }else{
        lastTick.current=performance.now();
        update(id,get(id),'foreground');
      }
    };
    const timer=setInterval(clock,1000);
    document.addEventListener('visibilitychange',visible);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
  },[entryId,paused,enabled]);

  useEffect(()=>()=>{if(textEvent.current)clearTimeout(textEvent.current.timer);},[]);

  async function freeze(reason:'submit'|'timeout') {
    const action=phase==='extension'?'endExtension':'lock';
    const alreadyLocked=phase==='official'?run.history?.lockedAt:run.history?.extensionLockedAt;
    if(entryId&&!alreadyLocked){
      commitAnswer(entryId);
      const draft=document.hidden?get(entryId):tick(entryId);
      replace(entryId,draft);
      const entries:Record<string,OfficialAnswer>={};
      for(const [id,current] of Object.entries(draftRef.current)){
        const snapshot=capture(id,reason,current);
        entries[id]={...toOfficial(current),finalSnapshotId:snapshot.snapshotId,finalInkDigest:snapshot.ink?await inkDigest(snapshot.ink):null};
      }
      return api<RunHistoryState & {entries?:Record<string,OfficialAnswer>}>(path+'/phase-transitions','POST',{action,entries});
    }
    return api<RunHistoryState & {entries?:Record<string,OfficialAnswer>}>(path+'/phase-transitions','POST',{action,entries:{}});
  }
  function adoptOfficial(entries:Record<string,OfficialAnswer>,ids:string[]) {
    for(const id of ids)update(id,{confidence:undefined,...(entries[id]??toOfficial(blankRunDraft()))});
  }
  function initializeExtension(official:Record<string,OfficialAnswer>,local:Record<string,RunDraft>) {
    const ids=new Set([...Object.keys(official),...Object.keys(local)]);
    const seeded=Object.fromEntries([...ids].map(id=>[id,{...blankRunDraft(),answer:official[id]?.answer??null,ink:local[id]?.ink}]));
    for(const [id,draft] of Object.entries(seeded)){
      committedAnswers.current.set(id,JSON.stringify(draft.answer));
      save(id,draft);
    }
    draftRef.current=seeded;
    setDrafts(seeded);
  }
  function reveal() { return api<PracticeSet>(path+'/phase-transitions','POST',{action:'reveal'}); }
  async function waitForLocalWrites() {
    await Promise.all(latestWrites.current.values());
    if(unsaved.current.size)throw Error('仍有草稿尚未儲存到本機');
  }
  return {drafts,draftRef,update,enter,leave,changeAnswer,commitAnswer,updateInk,clearInk,freeze,adoptOfficial,initializeExtension,reveal,syncStatus,localError,retry,waitForLocalWrites};
}
