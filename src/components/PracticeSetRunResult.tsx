import { useEffect, useState } from 'react';
import { displayAnswer } from '../types/learning';
import type { PracticeSet, SetRun, SetRunComparison } from '../types/practiceSet';
import { confidenceLabels, type RevealedRunDetails } from '../types/practiceRunHistory';
import { API_BASE } from '../services/api';
import { PracticeImage } from './PracticeQuestionCard';
import { RichText } from './RichText';
import { PracticeRunEntryHistory, PracticeRunReview, PracticeRunTimeline } from './PracticeRunHistoryPanel';
import { runPath } from '../services/practiceRunJournal';
import { requestPracticeSet as api } from '../services/practiceSetService';
import { downloadPracticeJson } from '../services/practiceRunExport';

const results = {
  correct: { label: '答對', color: 'text-status-resolved' },
  incorrect: { label: '答錯', color: 'text-status-eraser' },
  skipped: { label: '略過', color: 'text-text-muted' },
  pending: { label: '未提交', color: 'text-text-muted' },
};

export function formatPracticeDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
}

export function PracticeSetRunResult({ set, run }: { set: PracticeSet; run: SetRun }) {
  const [image, setImage] = useState<string | null>(null);
  const [historyEntry,setHistoryEntry]=useState<string|null>(null),[runReview,setRunReview]=useState(false),[timeline,setTimeline]=useState(false);
  const path=runPath(set.id,run.id);
  const [phases,setPhases]=useState<RevealedRunDetails|null>(null),[phaseError,setPhaseError]=useState('');
  const [phaseRequest,setPhaseRequest]=useState(0),[gradeBusy,setGradeBusy]=useState(false),[comparisonOpen,setComparisonOpen]=useState(false);
  useEffect(()=>{
    if(!run.history?.revealedAt)return;
    const controller=new AbortController();
    setPhaseError('');
    void api<RevealedRunDetails>(path+'/phase-details','GET',undefined,controller.signal).then(setPhases)
      .catch(e=>{if(!controller.signal.aborted)setPhaseError((e as Error).message);});
    return()=>controller.abort();
  },[path,run.history?.revealedAt,phaseRequest]);
  async function gradeExtension(entryId:string,result:'correct'|'incorrect'){
    if(gradeBusy)return;
    setGradeBusy(true);setPhaseError('');
    try{setPhases(await api<RevealedRunDetails>(`${path}/entries/${encodeURIComponent(entryId)}/extension-grade`,'PUT',{result}));}
    catch(e){setPhaseError((e as Error).message);}
    finally{setGradeBusy(false);}
  }
  const responses = new Map((run.responses || []).map(response => [response.entryId, response]));
  const summary = run.summary || { correct: 0, incorrect: 0, skipped: 0, durationMs: 0 };
  const counts = [['答對', summary.correct, results.correct.color], ['答錯', summary.incorrect, results.incorrect.color], ['略過', summary.skipped, results.skipped.color]] as const;
  const extendedCorrect=phases?.extension.filter(row=>row.result==='correct').length??0;
  const extendedGraded=phases?.extension.filter(row=>row.result==='correct'||row.result==='incorrect').length??0;
  const extendedRecovered=phases?.extension.filter(row=>row.result==='correct'&&['incorrect','skipped'].includes(responses.get(row.entryId)?.result??'')).length??0;
  return <div className="space-y-4">
    <div className="grid grid-cols-3 gap-2 text-center text-sm">
      {counts.map(([label, count, color]) => <div key={label} className="rounded-xl bg-page-bg p-3">
        <p className="text-text-muted">{label}</p><strong className={`text-2xl tabular-nums ${color}`}>{count}</strong>
      </div>)}
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
      <span>作答耗時 {formatPracticeDuration(summary.durationMs)}</span>
      {summary.correct + summary.incorrect > 0 && <span>答對率 {Math.round(summary.correct / (summary.correct + summary.incorrect) * 100)}%</span>}
      {!run.completedAt && <span>未提交 {Math.max(0, set.questions.length - responses.size)} 題</span>}
    </div>
    {phases?.extensionWallMs!=null&&<section className="space-y-1 rounded-xl bg-primary/5 p-3 text-sm">
      <h3 className="font-medium">延長作答</h3>
      <p>經過 {formatPracticeDuration(phases.extensionWallMs)} · 答對 {extendedCorrect}／已判分 {extendedGraded} 題</p>
      {extendedRecovered>0&&<p>正式作答未得分、延長後答對 {extendedRecovered} 題</p>}
    </section>}
    {phaseError&&<div className="flex items-center gap-2 text-xs text-status-eraser" role="alert">{phaseError}
      <button className="underline" type="button" onClick={()=>setPhaseRequest(n=>n+1)}>重新載入階段資料</button></div>}
    {run.completedAt&&(comparisonOpen?<PracticeRunComparison path={path} run={run} set={set} confidence={phases?.confidence}/>:
      <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-sm" onClick={()=>setComparisonOpen(true)}>配速與跨次比較</button>)}
    {run.completedAt&&<button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-sm"
      disabled={!!run.history?.revealedAt&&!phases}
      onClick={()=>downloadPracticeJson(`redolve-${run.id}`,{setId:set.id,title:set.title,run,phases})}>匯出作答結果</button>}
    {run.history?.revealedAt&&(runReview?<PracticeRunReview path={path+'/review'} label="整卷檢討"/>:
      <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-sm" onClick={()=>setRunReview(true)}>整卷檢討</button>)}
    {run.history&&(timeline?<PracticeRunTimeline path={path} questions={set.questions}/>:
      <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-sm" onClick={()=>setTimeline(true)}>整卷時間軸</button>)}
    <div className="space-y-2">
      {set.questions.map((question, index) => {
        const response = responses.get(question.id);
        const extended=phases?.extension.find(row=>row.entryId===question.id);
        const confidence=phases?.confidence[question.id];
        const result = results[response?.result || 'pending'];
        return <details key={question.id} className="rounded-xl border border-border-subtle p-3 text-sm"
          onToggle={event=>{if(!event.currentTarget.open&&historyEntry===question.id)setHistoryEntry(null);}}>
          <summary className="cursor-pointer">
            <span className="inline-flex w-[calc(100%-1rem)] flex-wrap items-center gap-x-2 gap-y-1">
              <span>第 {index + 1} 題</span><span className={`font-medium ${result.color}`}>{result.label}</span>
              {response?.gradingMethod && <span className="text-xs text-text-muted">{response.gradingMethod === 'self' ? '自評' : '自動判分'}</span>}
              {response && <span className="ml-auto tabular-nums text-xs text-text-muted">{formatPracticeDuration(response.durationMs)}</span>}
            </span>
          </summary>
          <div className="mt-3 space-y-3 border-t border-border-subtle pt-3">
            <RichText text={question.content.ocrText} />
            {!!question.content.options.length && <ul className="space-y-1">{question.content.options.map(option => <li key={option.id}>{option.label}　<RichText inline text={option.text} /></li>)}</ul>}
            {question.imageUrl && <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2" onClick={() => setImage(question.imageUrl)}>檢視原圖</button>}
            {response ? <>
              <p>本次答案　<RichText inline text={response.answer ? displayAnswer(response.answer, question.content) : '未填寫文字答案'} /></p>
              <p>當時正解　<RichText inline text={displayAnswer(question.content.correctAnswer, question.content)} /></p>
              {question.explanation && <div className="rounded-xl bg-page-bg p-3"><p className="mb-1 font-medium">解說</p><RichText text={question.explanation} /></div>}
              <p className="text-xs text-text-muted">返回作答 {response.revisits} 次 · 修改答案 {response.answerChanges} 次</p>
              {confidence&&<p className="text-xs text-text-muted">作答時的信心 · {confidenceLabels[confidence]}</p>}
            </> : <p className="text-text-muted">這題尚未提交作答。</p>}
            {extended&&<section className="space-y-2 rounded-xl bg-primary/5 p-3">
              <h4 className="font-medium">延長作答 · {formatPracticeDuration(extended.durationMs)}</h4>
              <p>答案　<RichText inline text={extended.answer?displayAnswer(extended.answer,question.content):'未填答案'}/></p>
              {extended.gradingMethod?<p>{results[extended.result as 'correct'|'incorrect'].label} · {extended.gradingMethod==='self'?'自評':'自動判分'}</p>:null}
              {!(question.content.correctAnswer?.kind==='choice'&&['single_choice','multiple_choice'].includes(question.content.questionType))&&
                <div className="flex flex-wrap gap-2">{(['correct','incorrect'] as const).map(value=><button key={value} type="button" disabled={gradeBusy}
                  className="min-h-11 rounded-xl border border-border-subtle px-3 text-sm" aria-pressed={extended.result===value}
                  onClick={()=>void gradeExtension(question.id,value)}>{value==='correct'?'延長答對':'延長答錯'}</button>)}</div>}
            </section>}
            {run.history&&(historyEntry===question.id?<PracticeRunEntryHistory path={path} question={question} revealed={!!run.history.revealedAt}
              hasExtension={!!run.history.extensionStartedAt} blankAnswer={!!response&&!response.answer}/>:
              <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2" onClick={()=>setHistoryEntry(question.id)}>回看草稿與作答歷程</button>)}
          </div>
        </details>;
      })}
    </div>
    {image && <PracticeImage url={`${API_BASE.replace(/\/api\/?$/, '')}${image}`} close={() => setImage(null)} />}
  </div>;
}

function PracticeRunComparison({path,run,set,confidence}: {path:string;run:SetRun;set:PracticeSet;confidence?:RevealedRunDetails['confidence']}) {
  const [comparison,setComparison]=useState<SetRunComparison|null>(null),[error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setError('');
    void api<SetRunComparison>(path+'/comparison','GET',undefined,controller.signal).then(setComparison)
      .catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
    return()=>controller.abort();
  },[path,retry]);
  const position=new Map(set.questions.map((entry,index)=>[entry.id,index+1]));
  const slowest=[...(run.responses??[])].filter(response=>response.durationMs>0).sort((a,b)=>b.durationMs-a.durationMs).slice(0,3);
  const previous=comparison?.previous;
  const before=new Map(previous?.responses?.map(response=>[response.entryId,response.result]));
  const recovered=(run.responses??[]).filter(r=>r.result==='correct'&&before.get(r.entryId)==='incorrect').length;
  const fellBack=(run.responses??[]).filter(r=>r.result==='incorrect'&&before.get(r.entryId)==='correct').length;
  const confidentMisses=(run.responses??[]).filter(r=>r.result==='incorrect'&&confidence?.[r.entryId]==='certain');
  return <section className="space-y-3 rounded-xl border border-border-subtle p-3 text-sm">
    <h3 className="font-medium">配速與跨次比較</h3>
    {slowest.length>0&&<div><p className="mb-1 text-text-muted">本次耗時最長的題目</p>
      <ul className="flex flex-wrap gap-2">{slowest.map(r=><li key={r.entryId} className="rounded-xl bg-page-bg px-3 py-2">
        第 {position.get(r.entryId)??'—'} 題 · {formatPracticeDuration(r.durationMs)} · {results[r.result].label}
      </li>)}</ul>
    </div>}
    {confidentMisses.length>0&&<p>有把握但答錯的題目有 {confidentMisses.length} 題。檢討時可先回看第 {confidentMisses.slice(0,3).map(r=>position.get(r.entryId)).join('、')} 題的最後推導。</p>}
    {error&&<div role="alert" className="text-status-eraser">{error} <button type="button" className="underline" onClick={()=>setRetry(n=>n+1)}>重試</button></div>}
    {!comparison&&!error&&<p role="status" className="text-text-muted">載入上一次作答…</p>}
    {comparison&&(previous?<div className="space-y-1">
      <p className="text-text-muted">同題組上一次完成於 {new Date(previous.completedAt??'').toLocaleString()}</p>
      <p>前次答對 {previous.summary?.correct??0} 題 · 本次答對 {run.summary?.correct??0} 題</p>
      <p>前次耗時 {formatPracticeDuration(previous.summary?.durationMs??0)} · 本次耗時 {formatPracticeDuration(run.summary?.durationMs??0)}</p>
      <p>同題由錯轉對 {recovered} 題 · 由對轉錯 {fellBack} 題</p>
    </div>:<p className="text-text-muted">這是此題組第一次完成的作答。</p>)}
  </section>;
}
