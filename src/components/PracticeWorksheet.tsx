import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { useStore } from '../store/useStore';
import type { DrawData } from '../types';
import type { LearningAnswer, LearningContent } from '../types/learning';
import { isChoiceQuestion } from '../types/practice';
import { DrawCanvas, type CanvasCommands } from './DrawCanvas';
import { FloatingPenToolbar } from './FloatingPenToolbar';
import { RichText } from './RichText';

export type AnswerMode = 'immediate' | 'settle' | 'compose';
export interface WorksheetDraft {
  answer: LearningAnswer;
  ink?: DrawData;
}
interface WorksheetProps {
  content: LearningContent;
  draft: WorksheetDraft;
  onAnswer?: (answer: LearningAnswer, mode: AnswerMode) => void;
  onCommitAnswer?: () => void;
  onInk?: (ink: DrawData, erased: boolean) => void;
  onClear?: (ink: DrawData) => void;
  label?: string;
  answerLocked?: boolean;
  readOnly?: boolean;
}

const spaceStep = 160;
const control = 'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-xl px-1.5 text-sm hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40 sm:px-3';

// Old drafts used a blank page. Move the entire vector layer below the prompt once,
// retaining stroke indices so existing eraser masks still refer to the same strokes.
function positionDraft(ink: DrawData | undefined, promptHeight: number) {
  if (!ink?.strokes.length || ink.promptHeight !== undefined || !promptHeight) return ink;
  return {
    ...ink, promptHeight,
    strokes: ink.strokes.map(stroke => ({
      ...stroke, points: stroke.points.map(([x, y, p]): [number, number, number] => [x, y + promptHeight, p]),
    })),
  };
}

export function PracticeWorksheet({ content, draft: { answer, ink }, onAnswer, onCommitAnswer,
  onInk, onClear, label = '草稿', answerLocked = false, readOnly = false }: WorksheetProps) {
  const tool = useStore(s => s.tool);
  const color = useStore(s => s.penColor);
  const width = useStore(s => s.penWidth);
  const viewport = useRef<HTMLDivElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const commands = useRef<CanvasCommands>(null);
  const group = useId();
  const composing = useRef(false);
  const [availableWidth, setAvailableWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [promptHeight, setPromptHeight] = useState(0);
  const choice = isChoiceQuestion(content);
  const locked = answerLocked || readOnly || !onAnswer;
  const editable = !readOnly && !!onInk;

  // Keep line wrapping fixed once the student writes. Scale the whole sheet together
  // on rotation or replay, including the native controls and the vector layer.
  useLayoutEffect(() => {
    const frame = viewport.current!, header = prompt.current!;
    const measure = () => {
      setAvailableWidth(frame.clientWidth);
      setContentWidth(header.offsetWidth);
      setPromptHeight(header.offsetHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const paperWidth = ink?.baseWidth || Math.max(contentWidth, availableWidth);
  // Keep a tablet draft legible even when opened on a phone.
  const scale = paperWidth && availableWidth ? Math.max(0.8, Math.min(1, availableWidth / paperWidth)) : 1;
  const data = useMemo(() => positionDraft(ink, promptHeight), [ink, promptHeight]);
  const scratch = data?.calcSpaceHeight ?? (editable ? 400 : 0);
  const height = Math.max(promptHeight, data?.promptHeight ?? 0) + scratch;
  const hasInk = Boolean(data?.strokes.length);
  const minimum = useMemo(() => {
    let bottom = 100;
    for (const stroke of data?.strokes ?? []) {
      for (const [, y] of stroke.points) bottom = Math.max(bottom, y + stroke.width - promptHeight);
    }
    return Math.ceil(bottom);
  }, [data, promptHeight]);

  function resize(next: number) {
    onInk?.({ ...data, strokes: data?.strokes ?? [], eraserMasks: data?.eraserMasks ?? [],
      promptHeight, calcSpaceHeight: Math.max(minimum, next) }, false);
  }
  function save(next: DrawData, erased = false) {
    const last = next.strokes.at(-1);
    if (!erased && last?.points.some(([, y]) => y > height - 100)) {
      next = { ...next, calcSpaceHeight: scratch + 400 };
    }
    onInk?.(next, erased);
  }
  function tapOption(x: number, y: number) {
    const row = document.elementsFromPoint(x, y).find(el => el.hasAttribute('data-practice-option'));
    if (!row || !prompt.current?.contains(row)) return false;
    row.querySelector('input')?.click();
    return true;
  }
  function textAnswer(value: string, mode: AnswerMode) {
    onAnswer?.(value ? { kind: 'text', text: value } : null, mode);
  }

  return <section aria-label={label} className="min-w-0 space-y-2">
    {editable && <div className="sticky top-1 z-10 mx-auto w-fit max-w-full">
      <div role="group" aria-label="草稿操作" className="flex max-w-full items-center gap-0.5 rounded-2xl border border-border-subtle bg-surface px-1 max-[370px]:[&_svg]:hidden">
        <button type="button" className={control} onClick={() => commands.current?.undo()} title="復原上一筆"><Undo2 size={16} />復原</button>
        <button type="button" className={control} onClick={() => commands.current?.redo()} title="重做上一筆"><Redo2 size={16} />重做</button>
        <button type="button" className={control} disabled={!hasInk} onClick={() => commands.current?.clear()} title="清空筆跡，保留答案"><Trash2 size={16} /><span className="min-[371px]:max-sm:sr-only">清空</span></button>
        <span className="mx-0.5 h-5 border-l border-border-subtle" />
        <button type="button" className={control} disabled={scratch <= minimum} onClick={() => resize(scratch - spaceStep)} title="縮短草稿，保留筆跡"><Minus size={16} />縮短</button>
        <button type="button" className={control} onClick={() => resize(scratch + spaceStep)} title="延伸草稿"><Plus size={16} />延伸</button>
      </div>
    </div>}
    <div ref={viewport} data-practice-scratchpad className="relative isolate overflow-x-auto rounded-2xl border border-border-subtle bg-page-bg">
      <div className="relative mx-auto overflow-hidden" style={{
        width: paperWidth ? paperWidth * scale : '100%', height: Math.ceil(height * scale),
      }}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ width: paperWidth || '100%', transform: `scale(${scale})` }}>
        <div ref={prompt} className="min-w-min space-y-3 bg-surface p-4" style={{ width: ink?.baseWidth || availableWidth || '100%' }}>
          <RichText text={content.ocrText} className="text-base leading-relaxed" />
          {choice && <fieldset disabled={locked} className="min-w-0 space-y-2">
            <legend className="sr-only">本次作答</legend>
            {content.options.map(option => {
              const selected = answer?.kind === 'choice' ? answer.optionIds : [];
              const checked = selected.includes(option.id);
              const single = content.questionType === 'single_choice';
              return <label key={option.id} data-practice-option className={'flex items-start rounded-xl border py-1 pr-3 ' +
                (checked ? 'border-primary/40 bg-primary/5' : 'border-border-subtle')}>
                <span className={'relative z-10 flex size-11 shrink-0 items-center justify-center ' + (locked ? 'pointer-events-none' : 'cursor-pointer')}>
                  {(onAnswer || answer) && <input name={group} type={single ? 'radio' : 'checkbox'} className="m-0" checked={checked}
                    onChange={e => onAnswer?.({ kind: 'choice', optionIds: single ? [option.id] :
                      e.target.checked ? [...selected, option.id] : selected.filter(id => id !== option.id) }, 'immediate')} />}
                </span>
                <span className="min-w-min break-words py-2.5 leading-6">{option.label}　<RichText inline text={option.text} /></span>
              </label>;
            })}
          </fieldset>}
        </div>
        <div className="border-t border-dashed border-border-subtle" style={{ height: scratch }}>
          {editable && !hasInk && <span className="block px-4 py-3 text-xs text-text-muted">{label}</span>}
        </div>
        {promptHeight > 0 && (editable || hasInk) && <div className={'absolute inset-0 ' + (editable ? '' : 'pointer-events-none')}>
          <DrawCanvas commandsRef={commands} initialDrawData={data} readOnly={!editable}
            promptHeight={promptHeight} calcSpaceHeight={scratch} activeTool={tool} activeColor={color} activeWidth={width}
            onSurfaceTap={choice && !locked ? tapOption : undefined}
            onClearDrawData={onClear} onSaveDrawData={ink => save(ink)} onSaveErasedDrawData={ink => save(ink, true)} />
        </div>}
      </div>
      </div>
    </div>
    {!choice && onAnswer && <label className="block text-sm">本次答案<span className="ml-1 text-text-muted">（也可在草稿作答）</span>
      <textarea readOnly={locked} rows={2} maxLength={16000} value={answer?.kind === 'text' ? answer.text : ''}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={e => { composing.current = false; textAnswer(e.currentTarget.value, 'settle'); }}
        onChange={e => textAnswer(e.target.value, composing.current ? 'compose' : 'settle')} onBlur={onCommitAnswer}
        className="mt-2 w-full rounded-xl border border-border-subtle bg-page-bg p-3" />
    </label>}
    {editable && <FloatingPenToolbar />}
  </section>;
}
