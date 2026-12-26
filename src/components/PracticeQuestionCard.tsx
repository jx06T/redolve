import { useEffect, useRef, useState } from 'react';
import Panzoom from '@panzoom/panzoom';
import type { PanzoomObject } from '@panzoom/panzoom';
import { Check, X, ZoomIn, ZoomOut } from 'lucide-react';
import { PracticeWorksheet, type WorksheetDraft } from './PracticeWorksheet';
import { AppDialog } from './AppDialog';
import { LearningDataDialog } from './LearningDataButton';
import { RichText } from './RichText';
import { practiceService, syncPractice } from '../services/practiceService';
import { gradePractice, hasChoiceKey } from '../types/practice';
import type { AttemptInput, PracticeQuestion } from '../types/practice';
import { useStore } from '../store/useStore';
import { API_BASE } from '../services/api';
const actionControl = 'inline-flex h-12 w-full min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border px-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40 sm:px-3 sm:text-sm';
const actionButton = actionControl + ' border-border-subtle bg-surface';
const primaryAction = actionControl + ' border-primary/30 bg-primary/10 text-primary-600 hover:bg-primary/15 dark:text-primary-300';
const resultTone = {
  correct: 'border-status-resolved/40 bg-status-resolved/15 text-[#276D56] dark:text-[#9CDCC4]',
  incorrect: 'border-status-eraser/40 bg-status-eraser/15 text-[#A0414A] dark:text-[#F0A8AE]',
};
const previewControl = 'flex min-h-11 min-w-11 items-center justify-center rounded-xl hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary';
const previewScales = [1, 1.25, 1.5, 2, 3, 4, 5];

export function PracticeImage({ url, close }: { url: string; close: () => void }) {
  const img = useRef<HTMLImageElement>(null), pan = useRef<PanzoomObject | null>(null);
  const [loaded, setLoaded] = useState(false), [scale, setScale] = useState(1.5);
  useEffect(() => {
    if (!loaded || !img.current) return;
    const element = img.current;
    const p = Panzoom(element, { startScale: 1.5, minScale: 1, maxScale: 5, contain: 'outside' }); pan.current = p;
    const updateScale = (event: Event) => { setScale((event as CustomEvent<{ scale: number }>).detail.scale); };
    element.addEventListener('panzoomchange', updateScale);
    return () => { element.removeEventListener('panzoomchange', updateScale); p.destroy(); pan.current = null; };
  }, [loaded]);
  return <AppDialog title="原圖（可能含答案）" onClose={close} size="wide">
    <div className="relative h-[min(68dvh,46rem)] overflow-hidden rounded-xl bg-page-bg" onWheel={e => pan.current?.zoomWithWheel(e.nativeEvent)}>
      <img ref={img} src={url} onLoad={() => setLoaded(true)} alt="原題圖片，可拖曳縮放" className="exam-paper-image h-full w-full object-contain" />
      <div role="group" aria-label="原圖縮放" onWheel={e => e.stopPropagation()} className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-2xl border border-border-subtle bg-surface/95 p-1 text-text-main shadow-[0_4px_20px_rgba(0,0,0,0.03)]">
        <label><span className="sr-only">原圖縮放倍率</span><select value={scale} title="選擇倍率並置中" onChange={e => { const value = Number(e.target.value); setScale(value); pan.current?.reset({ animate: false }); pan.current?.zoom(value, { animate: false }); }} className="min-h-11 rounded-xl bg-transparent px-2 text-sm focus-visible:outline-2 focus-visible:outline-primary">
          {!previewScales.includes(scale) && <option value={scale}>{Math.round(scale * 100)}%</option>}
          {previewScales.map(v => <option key={v} value={v}>{v * 100}%</option>)}
        </select></label>
        <button type="button" className={previewControl} onClick={() => pan.current?.zoomIn()} aria-label="放大原圖" title="放大原圖"><ZoomIn size={18} aria-hidden="true" /></button>
        <button type="button" className={previewControl} onClick={() => pan.current?.zoomOut()} aria-label="縮小原圖" title="縮小原圖"><ZoomOut size={18} aria-hidden="true" /></button>
      </div>
    </div>
  </AppDialog>;
}
export function PracticeQuestionCard({ question, sessionId, next, onRecorded }: {
  question: PracticeQuestion; sessionId: string; next: () => void; onRecorded: (result: import('../types/practice').PracticeRoundResult) => void;
}) {
  const uid = useStore(s => s.currentUser?.id || ''), eventId = useRef(crypto.randomUUID());
  const [draft, setDraft] = useState<WorksheetDraft>({ answer: null });
  const { answer } = draft;
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [editKey, setEditKey] = useState(false);
  const [openImage, setOpenImage] = useState(false), [everImage, setEverImage] = useState(false);
  const [currentQuestion, setCurrentQuestion] = useState(question);
  const displayContent = currentQuestion.content;
  const card = useRef<HTMLDivElement>(null), answerPanel = useRef<HTMLDivElement>(null), errorPanel = useRef<HTMLParagraphElement>(null);
  const answeredAt = useRef<string | null>(null);
  const active = useRef(true), lock = useRef(false);
  useEffect(() => { active.current = true; card.current?.scrollIntoView({ block: 'start' }); return () => { active.current = false; }; }, []);
  useEffect(() => { if (revealed) answerPanel.current?.scrollIntoView({ block: 'nearest' }); }, [revealed]);
  useEffect(() => { if (error) errorPanel.current?.scrollIntoView({ block: 'nearest' }); }, [error]);
  const automatic = hasChoiceKey(displayContent);
  let automaticResult: 'correct' | 'incorrect' | null = null;
  if (revealed && automatic) {
    try { automaticResult = gradePractice(displayContent, answer).result; }
    catch { /* Invalid answers return to the answering stage when revealing or editing. */ }
  }
  const reveal = () => {
    setError('');
    try {
      if (automatic) gradePractice(displayContent, answer);
      setRevealed(true);
    } catch (e) { setError((e as Error).message); }
  };
  const commit = async (selfResult?: 'correct' | 'incorrect') => {
    if (lock.current || useStore.getState().currentUser?.id !== uid) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const target = currentQuestion;
      const graded = gradePractice(target.content, answer, selfResult);
      const payload: AttemptInput = { id: eventId.current, questionId: target.id, revisionId: target.revisionId,
        sessionId, sessionItemId: question.sessionItemId, answer: graded.answer, ...(selfResult ? { selfResult } : {}),
        clientAnsweredAt: answeredAt.current ||= new Date().toISOString(), clientTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        usedOriginalImage: everImage };
      await practiceService.enqueue(uid, payload, target);
      if (!active.current || useStore.getState().currentUser?.id !== uid) return;
      onRecorded({ attemptId: payload.id, question: target, ...graded });
      void syncPractice(uid).catch(() => { /* The page shows the pending event count. */ });
      next();
    } catch (e) { if (active.current) setError((e as Error).message); }
    finally { lock.current = false; if (active.current) setBusy(false); }
  };
  const key = displayContent.correctAnswer;
  const keyLabel = !key ? '尚無正解，可先自評' : key.kind === 'text' ? key.text : key.optionIds.map(id => displayContent.options.find(o => o.id === id)?.label).join('、');
  return <div ref={card} className="space-y-3 pb-28">
    <section className="space-y-4 rounded-2xl border border-border-subtle bg-surface p-4 sm:p-5">
      <PracticeWorksheet content={displayContent} draft={draft} label="本輪草稿（換題即清除）"
        onAnswer={answer => setDraft(prev => ({ ...prev, answer }))} answerLocked={revealed || busy}
        onInk={ink => setDraft(prev => ({ ...prev, ink }))} />
      {revealed && <div ref={answerPanel} className="space-y-3 rounded-2xl bg-page-bg p-4">
        <p className="text-sm">正解：<RichText inline text={keyLabel} /></p>
        {automaticResult && <p role="status" className={'rounded-xl border px-3 py-2 text-sm ' + resultTone[automaticResult]}>自動判分：{automaticResult === 'correct' ? '這次答對' : '這次答錯'}（尚未記錄）</p>}
      </div>}
      {error && <p ref={errorPanel} role="alert" className="text-sm">{error}</p>}
    </section>
    <div role="group" aria-label="練習操作" aria-busy={busy} className="fixed inset-x-2 bottom-16 z-20 mx-auto max-w-2xl rounded-2xl border border-border-subtle bg-surface p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_4px_20px_rgba(0,0,0,0.03)] sm:inset-x-4 md:bottom-3">
        <div className="grid grid-cols-[1fr_1fr_2fr_0.75fr] items-center gap-1.5">
          <button type="button" className={actionButton} onClick={() => { setOpenImage(true); setEverImage(true); }}>檢視原圖</button>
          <button type="button" disabled={busy || !revealed} className={actionControl + ' border-status-warning/40 bg-status-warning/10 text-text-main hover:bg-status-warning/20' + (!revealed ? ' invisible' : '')} onClick={() => setEditKey(true)}>{key ? '答案有誤' : '補齊正解'}</button>
          <div className="min-w-0">
            {!revealed ? <button type="button" disabled={busy} className={primaryAction} onClick={reveal}>查看答案</button>
              : automatic ? <button type="button" disabled={busy || !automaticResult} className={actionControl + ' ' + (automaticResult ? resultTone[automaticResult] : 'border-primary/30 bg-primary/10 text-primary')} onClick={() => void commit()}>
                {busy ? '儲存中…' : '確認並下一題'}
              </button> : <div className="grid grid-cols-2 gap-1.5">
                <button type="button" aria-label="這次答對，記錄並前往下一題" disabled={busy} className={actionControl + ' ' + resultTone.correct + ' hover:bg-status-resolved/25'} onClick={() => void commit('correct')}><Check size={16} className="hidden sm:block" aria-hidden="true" />答對</button>
                <button type="button" aria-label="這次答錯，記錄並前往下一題" disabled={busy} className={actionControl + ' ' + resultTone.incorrect + ' hover:bg-status-eraser/25'} onClick={() => void commit('incorrect')}><X size={16} className="hidden sm:block" aria-hidden="true" />答錯</button>
              </div>}
          </div>
          <button type="button" disabled={busy} className={actionButton} onClick={next}>略過</button>
        </div>
    </div>
    {editKey && <LearningDataDialog questionRef={question.ref} initialQuestion={currentQuestion} onClose={() => setEditKey(false)} onSaved={q => {
      if (!q.id || !q.revisionId) { setError('題目目前無法使用'); return; }
      const changedShape = q.content.questionType !== displayContent.questionType || JSON.stringify(q.content.options.map(o => o.id)) !== JSON.stringify(displayContent.options.map(o => o.id));
      let needsAnswer = changedShape;
      if (hasChoiceKey(q.content)) {
        try { gradePractice(q.content, changedShape ? null : answer); } catch { needsAnswer = true; }
      }
      setCurrentQuestion({ ...currentQuestion, ...q, id: q.id, revisionId: q.revisionId }); setEditKey(false);
      setError(needsAnswer ? '題目資料已更新，請確認本次作答後再查看答案。' : '');
      if (changedShape) setDraft(prev => ({ ...prev, answer: null }));
      if (needsAnswer) setRevealed(false);
    }} />}
    {openImage && <PracticeImage url={`${API_BASE.replace(/\/api\/?$/, '')}${question.imageUrl}`} close={() => setOpenImage(false)} />}
  </div>;
}
