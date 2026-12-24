import { openDB, type DBSchema } from 'idb';
import type { DrawData } from '../types';
import type { PracticeSet, SetRun } from '../types/practiceSet';
import type { OfficialAnswer, RunEvent, RunPhase, SnapshotReason } from '../types/practiceRunHistory';
import { requestPracticeSet as api } from './practiceSetService';
import { SharingApiError } from './sharingApi';

export type RunDraft = OfficialAnswer & { ink?: DrawData; checkpointMs?: number; selfResult?: 'correct'|'incorrect'; skipped?: boolean };
export type SnapshotJob = {
  entryId:string; snapshotId:string; activeMs:number; capturedAt:string; reason:SnapshotReason; ink:DrawData|null; phase?:RunPhase;
};
type Job = {scope:string; path:string; event:RunEvent} | {scope:string; path:string; snapshot:SnapshotJob};
type Session = { set:PracticeSet; run:SetRun; index:number };
interface JournalDB extends DBSchema {
  sessions:{key:[string,string]; value:Session};
  drafts:{key:[string,string,string]; value:RunDraft};
  outbox:{key:string; value:Job; indexes:{scope:string}};
}
let journalDb: ReturnType<typeof openDB<JournalDB>> | undefined;
function db() {
  return journalDb ??= openDB<JournalDB>('redolve-practice-run-journal',1,{upgrade(database){
    database.createObjectStore('sessions');
    database.createObjectStore('drafts');
    database.createObjectStore('outbox').createIndex('scope','scope');
  }}).catch(error=>{journalDb=undefined;throw error;});
}
export const runPath = (setId:string,runId:string) => `/${encodeURIComponent(setId)}/runs/${encodeURIComponent(runId)}`;
export const getRunSession = async (uid:string,setId:string)=>(await db()).get('sessions',[uid,setId]);
export const getRunSessions = async (uid:string)=>(await db()).getAll('sessions',IDBKeyRange.bound([uid,''],[uid,'\uffff']));
export const putRunSession = async (uid:string,session:Session)=>(await db()).put('sessions',session,[uid,session.set.id]);
export async function clearRunSession(uid:string,setId:string,runId:string) {
  const tx=(await db()).transaction('sessions','readwrite');
  const existing=await tx.store.get([uid,setId]);
  if(existing?.run.id===runId)await tx.store.delete([uid,setId]);
  await tx.done;
}
export async function getRunDrafts(uid:string,runId:string,phase:'official'|'extension'='official') {
  const tx=(await db()).transaction('drafts');
  const range=IDBKeyRange.bound([uid,runId,''],[uid,runId,'\uffff']);
  const result:Record<string,RunDraft>={};
  for(let cursor=await tx.store.openCursor(range);cursor;cursor=await cursor.continue()){
    const key=cursor.key[2];
    if(phase==='extension'&&key.startsWith('extension:'))result[key.slice('extension:'.length)]=cursor.value;
    if(phase==='official'&&!key.startsWith('extension:'))result[key]=cursor.value;
  }
  return result;
}
export async function storeRunDraft(uid:string,setId:string,runId:string,entryId:string,draft:RunDraft,event?:RunEvent,snapshot?:SnapshotJob,phase:'official'|'extension'='official') {
  const tx=(await db()).transaction(['drafts','outbox'],'readwrite');
  const scope=JSON.stringify([uid,runId]),path=runPath(setId,runId);
  const writes:Promise<unknown>[]=[tx.objectStore('drafts').put(draft,[uid,runId,phase==='extension'?`extension:${entryId}`:entryId])];
  if(event)writes.push(tx.objectStore('outbox').put({scope,path,event},event.eventId));
  if(snapshot)writes.push(tx.objectStore('outbox').put({scope,path,snapshot},snapshot.snapshotId));
  await Promise.all([...writes,tx.done]);
}
export async function inkDigest(ink:DrawData) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(ink)));
  return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('');
}

export async function syncRunHistory(uid:string,runId:string, signal?:AbortSignal) {
  const database=await db(),scope=JSON.stringify([uid,runId]);
  const index=database.transaction('outbox').store.index('scope');
  const jobs=await index.getAll(scope);
  const events=jobs.flatMap(job=>'event' in job?[job]:[]).sort((a,b)=>
    a.event.occurredAt.localeCompare(b.event.occurredAt)||a.event.sequence-b.event.sequence);
  for(let offset=0;offset<events.length;offset+=25){
    const group=events.slice(offset,offset+25);
    await api(group[0].path+'/events','POST',{events:group.map(job=>job.event)},signal);
    const tx=database.transaction('outbox','readwrite');
    await Promise.all([...group.map(({event})=>tx.store.delete(event.eventId)),tx.done]);
  }
  let failed:unknown;
  const sentAssets=new Set<string>();
  for(const job of jobs){
    if(!('snapshot' in job))continue;
    const {entryId,snapshotId,ink,...snapshot}=job.snapshot;
    const path=`${job.path}/entries/${encodeURIComponent(entryId)}/snapshots/${encodeURIComponent(snapshotId)}`;
    try{
      const digest=ink?await inkDigest(ink):null;
      const assetKey=`${entryId}:${digest}`;
      const reference=ink&&sentAssets.has(assetKey);
      try{await api(path,'PUT',reference?{...snapshot,digest}:{...snapshot,ink},signal);}
      catch(error){if(!(error instanceof SharingApiError)||error.status!==404||!reference)throw error;await api(path,'PUT',{...snapshot,ink},signal);}
      sentAssets.add(assetKey);
      await database.delete('outbox',snapshotId);
    }catch(error){if(signal?.aborted)throw error; failed??=error;}
  }
  if(failed)throw failed;
  return !(await database.countFromIndex('outbox','scope',scope));
}

export async function syncOtherRuns(uid:string,activeRunId:string|undefined,signal:AbortSignal) {
  const prefix=JSON.stringify([uid]).slice(0,-1)+',';
  const range=IDBKeyRange.bound(prefix,prefix+'\uffff');
  const index=(await db()).transaction('outbox').store.index('scope');
  const runs:string[]=[];
  for(let cursor=await index.openKeyCursor(range,'nextunique');cursor&&runs.length<5;cursor=await cursor.continue()){
    const [,id]=JSON.parse(cursor.key) as [string,string];
    if(id!==activeRunId&&!runs.includes(id))runs.push(id);
  }
  for(const id of runs){if(signal.aborted)return;await syncRunHistory(uid,id,signal).catch(()=>{});}
}

export function toOfficial(draft: RunDraft): OfficialAnswer {
  const {answer,durationMs,revisits,answerChanges,usedOriginalImage,answeredAt,confidence}=draft;
  return {answer,durationMs,revisits,answerChanges,usedOriginalImage,answeredAt,...(confidence?{confidence}:{})};
}
