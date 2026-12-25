import type { DrawData } from '../../src/types';
import type { RunSnapshot } from '../../src/types/practiceRunHistory';
import { exportStrokesAsSvg } from '../../src/utils/exportImage';
import { ExternalApiError, missing } from './externalLearning';
import { getPracticeSet, getPracticeSetDetail, practiceSheet, readSetResponses } from './practiceSets';
import { listRunHistory, revealedEntryAnswers } from './practiceRunHistory';

export function runLinks(setId:string,runId:string,historyAvailable:boolean) {
  const url='/api/v1/practice-sets/'+encodeURIComponent(setId)+'/runs/'+encodeURIComponent(runId);
  return {url,sheetUrl:url+'/sheet',historyUrl:url+'/history',eventsUrl:historyAvailable?url+'/events':null,
    reviewUrl:historyAvailable?url+'/review':null,phaseDetailsUrl:historyAvailable?url+'/phase-details':null,
    comparisonUrl:url+'/comparison'};
}

function entryLinks(root:string,entryId:string,available:boolean) {
  const url=root+'/entries/'+encodeURIComponent(entryId);
  const snapshots=url+'/snapshots?phase=';
  return {url,eventsUrl:available?url+'/events':null,reviewUrl:available?url+'/review':null,
    snapshots:available?{official:snapshots+'official',extension:snapshots+'extension',review:snapshots+'review'}:null};
}

export async function externalHistory(db:D1Database,uid:string,setId:string,runId:string,query:Record<string,string>) {
  const directory=await listRunHistory(db,uid,setId,runId,query);
  const links=runLinks(setId,runId,directory.historyAvailable);
  return {...directory,setId,runId,links,items:directory.items.map(item=>({...item,hasReview:!!item.hasReview,
    links:entryLinks(links.url,item.entryId,directory.historyAvailable)}))};
}

export async function externalEntry(db:D1Database,uid:string,setId:string,runId:string,entryId:string) {
  const directory=await externalHistory(db,uid,setId,runId,{entryId});
  const item=directory.items[0];
  if(!item)missing('找不到這一題');
  const revealed=!!directory.revealedAt;
  const [sheet,responses]=await Promise.all([
    directory.historyAvailable?getPracticeSet(db,uid,setId,entryId):getPracticeSetDetail(db,uid,setId,entryId),
    readSetResponses(db,uid,setId,runId,entryId),
  ]);
  const question=practiceSheet(sheet,revealed||!directory.historyAvailable).questions[0];
  const answers=revealed?await revealedEntryAnswers(db,uid,setId,runId,entryId,question.content):{official:null,extension:null};
  return {...item,setId,runId,historyAvailable:directory.historyAvailable,
    question:{...question,imageUrl:question.imageUrl?.replace('/api/practice/questions/','/api/v1/questions/')??null},
    response:responses[0]??null,...answers};
}

export function snapshotLinks(setId:string,runId:string,entryId:string,snapshot:RunSnapshot) {
  const base=entryLinks(runLinks(setId,runId,true).url,entryId,true).url;
  const url=base+'/snapshots/'+encodeURIComponent(snapshot.snapshotId);
  const phase='?phase='+snapshot.phase;
  return {...snapshot,hasInk:snapshot.digest!==null,detailUrl:url+phase,
    inkUrl:snapshot.digest?base+'/assets/'+snapshot.digest:null,imageUrl:snapshot.digest?url+'/image'+phase:null};
}

// The practice scratchpad is a standalone vector layer. Reuse the website's pen
// geometry, but never interpolate arbitrary stored strings into the SVG.
export function practiceDraftSvg(raw:string) {
  const data=JSON.parse(raw) as DrawData;
  let width=data.baseWidth||800,height=Math.max(data.baseHeight||0,data.calcSpaceHeight||360),points=0;
  const tooLarge=()=>{throw new ExternalApiError(413,'DRAFT_TOO_LARGE','草稿過大，請使用 inkUrl 讀取向量筆跡');};
  if(data.strokes.length>4000)tooLarge();
  const strokes=data.strokes.map(stroke=>{
    points+=stroke.points.length;
    if(points>35000)tooLarge();
    for(const [x,y] of stroke.points){width=Math.max(width,x+16);height=Math.max(height,y+16);}
    const color=/^#(?:[a-f\d]{3}|[a-f\d]{4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(stroke.color)?stroke.color:'#374151';
    const opacity=typeof stroke.opacity==='number'&&Number.isFinite(stroke.opacity)?Math.max(0,Math.min(1,stroke.opacity)):undefined;
    return {...stroke,color,opacity};
  });
  if(width>50000||height>50000)tooLarge();
  const svg=exportStrokesAsSvg(strokes,Math.ceil(width),Math.ceil(height))
    .replace('>\n','>\n  <rect width="100%" height="100%" fill="#fafaf9"/>\n');
  return new Response(svg,{headers:{'Content-Type':'image/svg+xml; charset=utf-8','Cache-Control':'private, no-store',
    'Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-Type-Options':'nosniff'}});
}
