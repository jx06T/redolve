import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { requestPracticeSet } from '../services/practiceSetService';
import type { PracticeSet, PracticeSetSummary, SetRun } from '../types/practiceSet';
import { formatPracticeDuration, PracticeSetRunResult } from './PracticeSetRunResult';

const button = 'min-h-11 rounded-xl border border-border-subtle bg-surface px-4 py-2 text-sm disabled:opacity-40';
type RunPage = { items: SetRun[]; nextCursor?: string | null };

export function PracticeSetHistory({ set, onBack }: { set: PracticeSetSummary; onBack: () => void }) {
  const [runs, setRuns] = useState<SetRun[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<SetRun | null>(null);
  const [questionSet, setQuestionSet] = useState<PracticeSet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const setPath = `/${encodeURIComponent(set.id)}`;

  const loadRuns = async (next?: string) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError('');
    const params = new URLSearchParams({ limit: '20', ...(next ? { cursor: next } : {}) });
    try {
      const page = await requestPracticeSet<RunPage>(`${setPath}/runs?${params}`, 'GET', undefined, controller.signal);
      if (!controller.signal.aborted) { setRuns(previous => next ? [...previous, ...page.items] : page.items); setCursor(page.nextCursor ?? null); }
    } catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };
  useEffect(() => { void loadRuns(); return () => request.current?.abort(); }, [set.id]);

  const openRun = async (id: string) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError('');
    try {
      const [run, questions] = await Promise.all([
        requestPracticeSet<SetRun>(`${setPath}/runs/${encodeURIComponent(id)}`, 'GET', undefined, controller.signal),
        questionSet ? Promise.resolve(questionSet) : requestPracticeSet<PracticeSet>(setPath, 'GET', undefined, controller.signal),
      ]);
      if (!controller.signal.aborted) { setQuestionSet(questions); setSelected(run); }
    } catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };

  return <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0"><h2 className="text-lg font-semibold">歷次作答紀錄</h2><p className="mt-1 break-words text-sm text-text-muted">{set.title}</p></div>
      <button className={`${button} inline-flex items-center gap-1.5`} onClick={onBack}><ArrowLeft size={16} />返回題組</button>
    </header>
    {selected && questionSet ? <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3">
        <div><p className="font-medium">{new Date(selected.startedAt).toLocaleString()}</p><p className="mt-1 text-xs text-text-muted">{selected.completedAt ? '已完成' : '未完成'}</p></div>
        <button className={button} onClick={() => setSelected(null)}>返回紀錄</button>
      </div>
      <PracticeSetRunResult key={selected.id} set={questionSet} run={selected} />
    </> : <>
      {runs.map(run => <button key={run.id} type="button" disabled={loading} onClick={() => void openRun(run.id)}
        className="flex w-full items-center gap-3 rounded-xl border border-border-subtle p-3 text-left hover:bg-page-bg disabled:opacity-60">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium"><time dateTime={run.startedAt}>{new Date(run.startedAt).toLocaleString()}</time>
            <span className="text-xs font-normal text-text-muted">{run.completedAt ? '已完成' : '未完成'}</span></p>
          {run.summary && <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-muted">
            <span>答對 <span className="text-status-resolved tabular-nums">{run.summary.correct}</span></span>
            <span>答錯 <span className="text-status-eraser tabular-nums">{run.summary.incorrect}</span></span>
            <span>略過 {run.summary.skipped}</span><span>{formatPracticeDuration(run.summary.durationMs)}</span>
          </div>}
        </div>
        <span className="shrink-0 text-xs text-primary">查看結果</span><ChevronRight size={16} className="shrink-0 text-text-muted" aria-hidden="true" />
      </button>)}
      {loading && <p className="text-sm text-text-muted" role="status">載入作答紀錄…</p>}
      {!loading && !error && !runs.length && <p className="text-sm text-text-muted">這個題組尚無作答紀錄。</p>}
      {cursor && <button className={button} disabled={loading} onClick={() => void loadRuns(cursor)}>載入更早紀錄</button>}
    </>}
    {error && <div role="alert" className="space-y-2 text-sm text-status-eraser"><p>{error}</p><button className={button} onClick={() => void loadRuns()}>重新載入</button></div>}
  </section>;
}
