import { useState } from 'react';
import { displayAnswer } from '../types/learning';
import type { PracticeSet, SetRun } from '../types/practiceSet';
import { API_BASE } from '../services/api';
import { PracticeImage } from './PracticeQuestionCard';
import { RichText } from './RichText';
import { PracticeRunEntryHistory, PracticeRunReview, PracticeRunTimeline } from './PracticeRunHistoryPanel';
import { runPath } from '../services/practiceRunJournal';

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
  const responses = new Map((run.responses || []).map(response => [response.entryId, response]));
  const summary = run.summary || { correct: 0, incorrect: 0, skipped: 0, durationMs: 0 };
  const counts = [['答對', summary.correct, results.correct.color], ['答錯', summary.incorrect, results.incorrect.color], ['略過', summary.skipped, results.skipped.color]] as const;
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
    {run.history?.revealedAt&&(runReview?<PracticeRunReview path={path+'/review'} label="整卷檢討"/>:
      <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-sm" onClick={()=>setRunReview(true)}>整卷檢討</button>)}
    {run.history&&(timeline?<PracticeRunTimeline path={path} questions={set.questions}/>:
      <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2 text-sm" onClick={()=>setTimeline(true)}>整卷時間軸</button>)}
    <div className="space-y-2">
      {set.questions.map((question, index) => {
        const response = responses.get(question.id);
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
            </> : <p className="text-text-muted">這題尚未提交作答。</p>}
            {run.history&&(historyEntry===question.id?<PracticeRunEntryHistory path={path} question={question} revealed={!!run.history.revealedAt}/>:
              <button type="button" className="min-h-11 rounded-xl border border-border-subtle px-3 py-2" onClick={()=>setHistoryEntry(question.id)}>回看草稿與作答歷程</button>)}
          </div>
        </details>;
      })}
    </div>
    {image && <PracticeImage url={`${API_BASE.replace(/\/api\/?$/, '')}${image}`} close={() => setImage(null)} />}
  </div>;
}
