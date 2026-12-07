import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import { Item, DrawData } from '../types';
import { formatProblemCode } from './StatusBadge';
import { ConfirmModal } from './ConfirmModal';
import { getQueuedDraws } from '../services/offlineStorage';
import { ShareModal } from './ShareModal';
import { ImageViewerModal } from './ImageViewerModal';
import { ProblemCardHeader } from './problem/ProblemCardHeader';
import { ProblemCardWorkspace } from './problem/ProblemCardWorkspace';
import { ProblemCardScratchpadControls } from './problem/ProblemCardScratchpadControls';
import { ProblemCardFooter } from './problem/ProblemCardFooter';
import { SmartCTA } from './SmartCTA';
import { useOwnedWork } from '../hooks/useOwnedWork';
import { itemInk, itemInkSeq } from '../services/ownedWorkController';
import { downloadWorkDraft } from '../services/workService';
import { WorkConflictDialog } from './WorkConflictDialog';
import {beginWorkInteraction,endWorkInteraction,isWorkInteracting} from '../services/workInteraction';
import {sameWork,rebaseTextPosition} from '../services/workMerge';
import { LearningDataButton } from './LearningDataButton';
import { QuestionStarButton } from './QuestionStarButton';
import type { QuestionStarTarget } from '../services/questionStarService';
import type { PersonalQuestionRef } from '../types/learning';
import { learningService } from '../services/learningService';
import { cancelCorrection, enqueueCorrection, syncCorrections } from '../services/correctionService';

import {
  getProblemImageUrl,
  fetchProblemById,
} from '../services/api';
import { useStore } from '../store/useStore';
import { useProblemActions } from '../hooks/useProblemActions';
import { exportProblemAsImage } from '../utils/exportImage';
import { DEFAULT_CALC_SPACE_HEIGHT, DEFAULT_BASE_WIDTH } from '../config/constants';
import { Link } from 'react-router-dom';

export type ProblemCardWork={
  starTarget?:QuestionStarTarget;starred?:boolean;onStarred?:(starred:boolean)=>void;
  learningRef?: PersonalQuestionRef;
  learningSourceIdentity?: string;
  editorVersion?:number;
  image:string;saveInk:(data:DrawData)=>void;saveNotes:(notes:string)=>void;
  toggleStatus:()=>Promise<void | boolean>;toggleArchive:()=>Promise<void>;reload:()=>Promise<void>;
  copyText?:()=>Promise<string>;remove?:()=>void;share?:()=>void;
  references?:DrawData[];referenceControls?:React.ReactNode;referenceNotes?:React.ReactNode;label:React.ReactNode;notesLabel?:string;syncStatus?:React.ReactNode;beforeWorkspace?:React.ReactNode;afterNotes?:React.ReactNode;footerActions?:React.ReactNode;reloadLabel?:string;
};
interface ProblemCardProps {
  work?:ProblemCardWork;onAddToCollection?:()=>void;
  problem: Item;
  problemIndex?: number;
  readOnly?: boolean;
  onEditMetadata?: (problem: Item) => void;
  onStatusResolved?: (problemId: string) => void;
  onDeleted?: (problemId: string) => void;
  onChanged?: () => void;
  onStarred?: (starred:boolean) => void;
  streamSearch?: boolean;
  onNext?: () => void;
  memberships?: {entry_id:string;collection_id:string;title:string;state:string;
    lifecycle:string;visibility:string}[];
}

export const ProblemCard: React.FC<ProblemCardProps> = ({
  problem: inputProblem,
  problemIndex,
  readOnly = false,
  onEditMetadata,
  onStatusResolved,
  onDeleted,
  onChanged,
  onStarred,
  streamSearch = false,
  memberships = [],work,onAddToCollection,onNext,
}) => {
  const {
    tool,
    penColor,
    penWidth,
    eraserActive,
    updateProblemInStore,
    showToast,
    activeProblemId,
    taxonomies,
    inPageSearchQuery,
    registerInPageMatch,
    unregisterInPageMatch,
    inPageMatches,
    inPageCurrentIndex,
    notesVisible: globalNotesVisible,
    notesVisibilityRevision,
  } = useStore();

  const { toggleStatus, toggleArchive, saveDrawData, saveTypedNotes, deleteItem } = useProblemActions();

  const ownedEnabled = !work && !inputProblem.id.startsWith('temp_');
  const owned = useOwnedWork(inputProblem, ownedEnabled);
  const completingRef = useRef(false);
  const [completing, setCompleting] = useState(false);
  const problem = React.useMemo(() => owned.state ? {...inputProblem,
    draw_data: JSON.stringify(owned.state.ink), typed_notes: owned.state.notes,
    draw_seq: owned.state.inkSeq, notes_seq: owned.state.notesSeq} : inputProblem, [inputProblem, owned.state]);
  const workspaceReadOnly = readOnly || ownedEnabled && (!owned.state || owned.state.restoring || owned.state.storageFailed || owned.state.status==='conflict');
  const [cloudWork, setCloudWork] = useState<Item | null>(null);
  useEffect(()=>{if(owned.state?.status==='conflict'&&owned.state.cloud)setCloudWork(owned.state.cloud);},[owned.state?.status,owned.state?.cloud]);

  const isActive = activeProblemId === problem.id;

  const offlineSeq = useRef(itemInkSeq(problem));
  const [isResolved, setIsResolved] = useState<boolean>(problem.status === 'resolved');
  const [notesOverride, setNotesOverride] = useState<{ revision: number; visible: boolean } | null>(null);
  // Single-question overrides last until the next global action. Deriving this
  // during render also gives newly mounted/virtualized cards the current choice.
  const notesVisible = notesOverride?.revision === notesVisibilityRevision ? notesOverride.visible : globalNotesVisible;
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState<boolean>(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState<boolean>(false);
  const [isReloading, setIsReloading] = useState<boolean>(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState<boolean>(false);
  const [reloadVersion, setReloadVersion] = useState<number>(0);
  const [readyImage, setReadyImage] = useState<string>('');

  const getInitialCalcSpaceHeight = useCallback(() => {
    if (problem.draw_data) {
      try {
        const parsed: DrawData =
          typeof problem.draw_data === 'string'
            ? JSON.parse(problem.draw_data)
            : problem.draw_data;
        if (typeof parsed.calcSpaceHeight === 'number') {
          return parsed.calcSpaceHeight;
        }
        if (parsed.expansions && parsed.expansions.length > 0) {
          const last = parsed.expansions[parsed.expansions.length - 1];
          if (typeof last.addedHeight === 'number') {
            return Math.max(0, last.addedHeight);
          }
        }
      } catch { }
    }
    return DEFAULT_CALC_SPACE_HEIGHT;
  }, [problem.draw_data]);

  const calcSpaceHeightRef = useRef<number>(getInitialCalcSpaceHeight());
  const [calcSpaceHeight, setCalcSpaceHeight] = useState<number>(() => calcSpaceHeightRef.current);
  // Folding is a view operation: keep the saved coordinate space and ink intact.
  const [isScratchpadCollapsed, setIsScratchpadCollapsed] = useState(false);
  const latestDrawDataRef = useRef<DrawData | null>(null);

  const workspaceRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  useEffect(() => {
    if (!workspaceRef.current) return;
    const updateWidth = () => {
      if (workspaceRef.current) {
        setContainerWidth(workspaceRef.current.clientWidth);
      }
    };
    updateWidth();
    const ro = new ResizeObserver(() => updateWidth());
    ro.observe(workspaceRef.current);
    return () => ro.disconnect();
  }, []);

  const baseWidth = (() => {
    if (!problem.draw_data) return containerWidth > 0 ? containerWidth : DEFAULT_BASE_WIDTH;
    try {
      const parsed = typeof problem.draw_data === 'string' ? JSON.parse(problem.draw_data) : problem.draw_data;
      if (typeof parsed?.baseWidth === 'number' && parsed.baseWidth > 0) {
        return parsed.baseWidth;
      }
      // If legacy strokes exist without baseWidth, fallback to DEFAULT_BASE_WIDTH for scale consistency
      if (Array.isArray(parsed?.strokes) && parsed.strokes.length > 0) {
        return DEFAULT_BASE_WIDTH;
      }
      return containerWidth > 0 ? containerWidth : DEFAULT_BASE_WIDTH;
    } catch {
      return containerWidth > 0 ? containerWidth : DEFAULT_BASE_WIDTH;
    }
  })();

  const responsiveScale = containerWidth > 0 && baseWidth > 0 ? containerWidth / baseWidth : 1.0;
  const renderedCalcSpaceHeight = Math.round(calcSpaceHeight * responsiveScale);
  const [typedNotes, setTypedNotes] = useState<string>(problem.typed_notes || '');
  const notesRef=useRef<HTMLTextAreaElement>(null),compositionToken=useRef({});
  useEffect(()=>()=>endWorkInteraction(compositionToken.current),[]);
  const [isSavingInk,setIsSavingInk]=useState(false);
  const drawSavingSeq=useRef(0),notesSavingSeq=useRef(0);
  const [isSavingNotes, setIsSavingNotes] = useState<boolean>(false);

  useEffect(() => {
    setIsResolved(problem.status === 'resolved');
  }, [problem.status]);
  useLayoutEffect(()=>{
    const el=notesRef.current,next=problem.typed_notes||'',previous=el?.value||'';
    const focused=el===document.activeElement,start=el?.selectionStart??0,end=el?.selectionEnd??0;
    setTypedNotes(next);
    if(focused&&previous!==next)queueMicrotask(()=>{
      if(notesRef.current===el&&el===document.activeElement)el?.setSelectionRange(rebaseTextPosition(previous,next,start),rebaseTextPosition(previous,next,end));
    });
  },[problem.typed_notes]);

  const cardRef = useRef<HTMLDivElement>(null);

  // In-Page Search matching logic
  useEffect(() => {
    if(streamSearch)return;
    if (!inPageSearchQuery) {
      unregisterInPageMatch(problem.id);
      return;
    }
    const q = inPageSearchQuery.toLowerCase();
    const source = problem.source?.toLowerCase() || '';
    const keywordsStr = typeof problem.keywords === 'string' ? problem.keywords.toLowerCase() : '';
    const keywordTokens = typeof problem.keyword_tokens === 'string' ? problem.keyword_tokens.toLowerCase() : '';
    const notes = problem.typed_notes?.toLowerCase() || '';
    
    if (source.includes(q) || keywordsStr.includes(q) || keywordTokens.includes(q) || notes.includes(q)) {
      registerInPageMatch(problem.id);
    } else {
      unregisterInPageMatch(problem.id);
    }
  }, [inPageSearchQuery, problem, registerInPageMatch, unregisterInPageMatch,streamSearch]);

  useEffect(() => {
    return () => {
      if(!streamSearch)unregisterInPageMatch(problem.id);
    };
  }, [problem.id, unregisterInPageMatch,streamSearch]);

  const isActiveMatch = inPageMatches.length > 0 && inPageMatches[inPageCurrentIndex] === problem.id;

  useEffect(() => {
    if (isActiveMatch && cardRef.current) {
      cardRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [isActiveMatch]);

  // Explicit version adoption also resets geometry and the canvas history, even
  // when the cloud ink is blank or identical to the last emitted drawing.
  const editorVersion=work?.editorVersion??owned.state?.editorVersion??0;
  useLayoutEffect(() => {
    latestDrawDataRef.current = itemInk(problem);
    offlineSeq.current = itemInkSeq(problem);
    const height=getInitialCalcSpaceHeight();
    calcSpaceHeightRef.current=height;
    setCalcSpaceHeight(height);
    setTypedNotes(problem.typed_notes||'');
    setIsScratchpadCollapsed(false);
  }, [problem.id,editorVersion]);

  useEffect(()=>{
    if((!work&&!owned.state)||!problem.draw_data)return;
    try{const ink:DrawData=JSON.parse(problem.draw_data);latestDrawDataRef.current=ink;
      if(typeof ink.calcSpaceHeight==='number'){calcSpaceHeightRef.current=ink.calcSpaceHeight;setCalcSpaceHeight(ink.calcSpaceHeight);}
    }catch{/* Leave a valid local workspace intact. */}
  },[work||owned.state?problem.draw_data:null]);

  const handleToggleStatus = async () => {
    if(readOnly)return false;
    if(work){try{if (await work.toggleStatus() === false) return false;onChanged?.();return true;}catch(e){showToast(e instanceof Error?e.message:'儲存失敗','error');return false;}}
    const nextStatus = await toggleStatus(problem);onChanged?.();
    setIsResolved(nextStatus === 'resolved');
    if (nextStatus === 'resolved' && onStatusResolved) {
      onStatusResolved(problem.id);
    }
    return nextStatus === 'resolved' || nextStatus === 'unsolved';
  };
  const personalRef: PersonalQuestionRef | undefined = work?.learningRef || (!work && !problem.id.startsWith('temp_') ? { kind: 'owned', itemId: problem.id } : undefined);
  const recognizeCurrentCorrection = async (force = true, snapshot?: { ink: DrawData; notes: string }) => {
    const uid = useStore.getState().currentUser?.id;
    if (!uid || !personalRef) throw Error('請登入並使用個人題目');
    await enqueueCorrection(uid, personalRef, imageUrl, snapshot?.ink || structuredClone(latestDrawDataRef.current || itemInk(problem)),
      snapshot?.notes ?? typedNotes, work?.learningSourceIdentity || problem.image_url, force, workspaceRef.current?.querySelector('img') || undefined);
    await syncCorrections(uid);
    return learningService.read(personalRef);
  };
  const completeCorrection = async () => {
    if (completingRef.current) return;
    if (isWorkInteracting()) { showToast('請先完成目前這一筆或文字輸入，再按完成訂正', 'info'); return; }
    completingRef.current = true; setCompleting(true);
    const wasCompleting = !isResolved, uid = useStore.getState().currentUser?.id;
    const snapshot = { ink: structuredClone(latestDrawDataRef.current || itemInk(problem)), notes: typedNotes, image: workspaceRef.current?.querySelector('img') || undefined };
    try {
      if (!await handleToggleStatus()) return;
      if (personalRef && uid) {
        if (wasCompleting) {
          // Run independently of this card's lifetime; the composite is captured before advancing.
          try { await enqueueCorrection(uid, personalRef, imageUrl, snapshot.ink, snapshot.notes, work?.learningSourceIdentity || problem.image_url, false, snapshot.image);
            void syncCorrections(uid).catch(() => {});
          } catch { showToast('訂正已完成；AI 圖片尚未保留，可稍後在辨識框重新整理', 'info', 4000); }
        } else await cancelCorrection(uid, personalRef);
      }
      if (wasCompleting) onNext?.();
    } catch (error) {
      showToast(error instanceof Error ? error.message : '這次操作未完成，請檢查同步狀態後重試', 'error');
    } finally { completingRef.current = false; setCompleting(false); }
  };

  const handleToggleArchive = async () => {
    if(readOnly)return;
    if(work){try{await work.toggleArchive();onChanged?.();}catch(e){showToast(e instanceof Error?e.message:'儲存失敗','error');}return;}
    await toggleArchive(problem,{retainCard:streamSearch});onChanged?.();
    // Bug 3 fix: the resulting status is always either 'archived' or 'unsolved',
    // never 'resolved'. Sync local state unconditionally to prevent stale isResolved.
    setIsResolved(false);
  };

  const handleTypedNotesChange = (text: string) => {
    if(workspaceReadOnly)return;
    setTypedNotes(text);
    if(work){work.saveNotes(text);return;}
    if(owned.controller){owned.controller.notes(text);return;}
    setIsSavingNotes(true);const generation=++notesSavingSeq.current;
    updateProblemInStore(problem.id, { typed_notes: text });

    void (async () => {
      try {
        await saveTypedNotes(problem, text);
      } finally {
        if(generation===notesSavingSeq.current)setIsSavingNotes(false);
      }
    })();
  };

  const handleSaveDraw = useCallback(
    (drawData: DrawData, explicitHeight?: number) => {
      const activeHeight = typeof explicitHeight === 'number' ? explicitHeight : calcSpaceHeightRef.current;
      const dataWithHeight: DrawData = { ...drawData, calcSpaceHeight: activeHeight };
      latestDrawDataRef.current = dataWithHeight;

      if(workspaceReadOnly)return;
      if(work){work.saveInk(dataWithHeight);return;}
      if(owned.controller){owned.controller.ink(dataWithHeight);return;}
      setIsSavingInk(true);const generation=++drawSavingSeq.current;
      const nextSeq=++offlineSeq.current;
      void (async () => {
        try{await saveDrawData(problem, dataWithHeight, nextSeq);}finally{if(generation===drawSavingSeq.current)setIsSavingInk(false);}
      })();
    },
    [problem, saveDrawData,work,workspaceReadOnly,owned.controller]
  );

  const updateCalcHeight = (newHeight: number | ((prev: number) => number)) => {
    const next = typeof newHeight === 'function' ? newHeight(calcSpaceHeightRef.current) : newHeight;
    const clamped = Math.max(0, Math.min(3000, next));
    calcSpaceHeightRef.current = clamped;
    setCalcSpaceHeight(clamped);
    if (clamped > 0) setIsScratchpadCollapsed(false);

    try {
      const parsed: DrawData = latestDrawDataRef.current ?? (problem.draw_data
        ? (typeof problem.draw_data === 'string' ? JSON.parse(problem.draw_data) : problem.draw_data)
        : { strokes: [], eraserMasks: [] });
      handleSaveDraw({ ...parsed, calcSpaceHeight: clamped,
        baseWidth: parsed.baseWidth || baseWidth,
        expansions: [{ addedHeight: clamped, atY: clamped }],
      }, clamped);
    } catch (err) {
      console.error('Failed to update calc height:', err);
    }
  };

  const confirmDelete = async () => {
    try {
      setIsDeleting(true);
      await deleteItem(problem);
      onDeleted?.(problem.id);
    } catch {
      // toast already shown by deleteItem
    } finally {
      setIsDeleting(false);
      setIsDeleteModalOpen(false);
    }
  };


  const handleExport = async () => {
    try {
      setIsExporting(true);
      showToast('正在合成高清訂正圖檔...', 'info', 2000);
      const filename = `redolve_${problem.topic_id || 'problem'}_${problem.id.substring(0, 8)}.png`;
      await exportProblemAsImage(imageUrl, notesVisible ? problem.draw_data : null, filename);
      showToast('錯題卡片已順利導出！', 'success', 2500);
    } catch (err) {
      console.error('Export failed:', err);
      showToast('圖檔導出失敗，請稍後重試', 'error', 3000);
    } finally {
      setIsExporting(false);
    }
  };

  const handleReloadProblem = async () => {
    if (isReloading) return;
    setIsReloading(true);
    try {
      if(work){await work.reload();setReloadVersion(v=>v+1);return;}
      if (problem.id.startsWith('temp_')) {
        setIsReloading(false);
        return;
      }
      const freshProblem = await fetchProblemById(problem.id);
      if(owned.controller?.pending()) {setCloudWork(freshProblem);return;}
      owned.controller?.adoptCloud(freshProblem);
      latestDrawDataRef.current = null;
      updateProblemInStore(problem.id, freshProblem);
      setIsResolved(freshProblem.status === 'resolved');
      setTypedNotes(freshProblem.typed_notes || '');
      setReloadVersion((v) => v + 1);

      if (freshProblem.draw_data) {
        try {
          const parsed: DrawData =
            typeof freshProblem.draw_data === 'string'
              ? JSON.parse(freshProblem.draw_data)
              : freshProblem.draw_data;
          if (typeof parsed.calcSpaceHeight === 'number') {
            calcSpaceHeightRef.current = parsed.calcSpaceHeight;
            setCalcSpaceHeight(parsed.calcSpaceHeight);
          }
        } catch { }
      }
      showToast('已重新載入本題最新狀態', 'success', 2000);
    } catch (err: any) {
      console.error('Failed to reload problem:', err);
      showToast(err?.message || '重新載入失敗，請稍後重試', 'error', 3000);
    } finally {
      setIsReloading(false);
    }
  };

  const keywordsArray: string[] = (() => {
    if (!problem.keywords) return [];
    try {
      const parsed = typeof problem.keywords === 'string' ? JSON.parse(problem.keywords) : problem.keywords;
      if (Array.isArray(parsed)) {
        return parsed.map((k) => String(k).replace(/^"|"$/g, '').trim()).filter(Boolean);
      }
      return [];
    } catch {
      return typeof problem.keywords === 'string'
        ? problem.keywords.split(',').map((k) => k.replace(/^"|"$/g, '').trim()).filter(Boolean)
        : [];
    }
  })();

  // For offline guest items the image is stored locally as a Blob URL and
  // already present in problem.image_url.  Only fall back to the server API
  // endpoint for items that actually live in the cloud (non-blob URLs).
  const isOfflineItem = problem.image_url?.startsWith('blob:');
  const baseImageUrl = work?work.image:isOfflineItem
    ? problem.image_url
    : getProblemImageUrl(problem.id);
  const imageUrl = reloadVersion > 0
    ? `${baseImageUrl}${baseImageUrl.includes('?') ? '&' : '?'}v=${reloadVersion}`
    : baseImageUrl;
  const problemCode = formatProblemCode(problem, taxonomies);

  return (
    <div data-reader-loading={readyImage !== imageUrl} style={{'--reader-row-margin':'1.5rem'} as React.CSSProperties} className="space-y-4 mb-6">
      {onNext&&isActive&&!readOnly&&<SmartCTA action={{resolved:isResolved,disabled:problem.status==='archived'||completing,run:async()=>{
        if(isResolved)onNext();else await completeCorrection();
      }}}/>}
      {/* Visual Divider & Problem Code Header */}
      {problemIndex !== undefined && (
        <div className="flex items-center space-x-3 text-text-muted my-2 select-none">
          <div className="flex-1 h-px bg-border-subtle" />
          <span className="text-[11px] font-mono font-bold tracking-wider px-3 py-1 rounded-full bg-neutral-100 text-text-muted">
            {problemCode}
          </span>
          <div className="flex-1 h-px bg-border-subtle" />
        </div>
      )}

      {/* Main Problem Card Container */}
      <div
        id={`problem-${problem.id}`}
        ref={cardRef}
        data-problem-id={problem.id}
        className={`bg-surface border rounded-3xl p-3 sm:p-5 transition-all duration-300 scroll-mt-[120px] ${
          isActiveMatch
            ? 'border-primary shadow-2xl ring-2 ring-primary ring-offset-2 ring-offset-surface scale-[1.01] z-10 relative'
            : isActive
              ? 'border-primary shadow-md ring-1 ring-primary/20'
              : 'border-border-subtle shadow-xs hover:border-border-subtle/80 hover:shadow-sm'
        }`}
      >
        {/* Header Bar */}
        <ProblemCardHeader
          problem={problem}
          problemCode={problemCode}
          problemIndex={problemIndex}
          readOnly={readOnly}
          isReloading={isReloading}
          notesVisible={notesVisible}
          isExporting={isExporting}
          onReload={handleReloadProblem}
          onToggleNotes={() => setNotesOverride({ revision: notesVisibilityRevision, visible: !notesVisible })}
          onExport={handleExport}
          onOpenShareModal={work?work.share:()=>setIsShareModalOpen(true)}
          onOpenDeleteModal={work?undefined:()=>setIsDeleteModalOpen(true)}
          copyText={work?.copyText}
          onEditMetadata={onEditMetadata}
          reloadLabel={work?.reloadLabel}
          starAction={(!work||work.starTarget)&&<QuestionStarButton target={work?.starTarget||{kind:'owned',itemId:problem.id}} starred={work?.starred??!!problem.starred} onChanged={work?work.onStarred:onStarred}/>}
          learningAction={!readOnly && useStore.getState().currentUser?.id &&
            (work?.learningRef || !work && !problem.id.startsWith('temp_')) ?
            <LearningDataButton questionRef={work?.learningRef || { kind: 'owned', itemId: problem.id }} active={isActive || !onNext}
              corrected={isResolved || problem.status === 'archived' && problem.review_count > 0} onRecognize={() => recognizeCurrentCorrection()}
              refreshKey={`${problem.content_seq || 0}:${problem.status}:${reloadVersion}`} /> : undefined}
          sourceLabel={work?.label||memberships.filter(m=>m.state==='included'&&m.lifecycle!=='deleted').slice(0,2).map(m=><Link key={m.entry_id} to={`/settings/collections/${m.collection_id}`} className="rounded-lg bg-neutral-100 px-2.5 py-1 text-xs text-text-muted underline">{m.lifecycle==='active'?(m.visibility==='public'?'公開':'共用'):m.lifecycle==='draft'?'草稿':'已暫停'} · {m.title}</Link>)}
        />
        {/* Keywords Chips */}
        {keywordsArray.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-3 pb-2">
            {keywordsArray.map((kw, idx) => (
              <span
                key={idx}
                className="px-2.5 py-1 text-xs rounded-xl bg-neutral-100 text-text-main font-medium max-w-full truncate min-w-0"
              >
                #{kw}
              </span>
            ))}
          </div>
        )}

        {work?.beforeWorkspace}
        {notesVisible && work?.referenceControls}
        {/* Unified Image & Calculation Scratchpad Workspace */}
        <ProblemCardWorkspace
          editorVersion={editorVersion}
          imageUrl={imageUrl}
          onImageReady={() => setReadyImage(imageUrl)}
          drawData={problem.draw_data}
          referenceLayers={work?.references}
          calcSpaceHeight={calcSpaceHeight}
          renderedCalcSpaceHeight={isScratchpadCollapsed ? 0 : renderedCalcSpaceHeight}
          workspaceRef={workspaceRef}
          tool={tool}
          penColor={penColor}
          penWidth={penWidth}
          eraserActive={eraserActive}
          readOnly={workspaceReadOnly}
          inkVisible={notesVisible}
          onSaveDraw={handleSaveDraw}
          onOpenLightbox={() => setIsLightboxOpen(true)}
        />

        {/* Scratchpad Height Controls */}
        {(!readOnly || work?.syncStatus || owned.state) && (
          <ProblemCardScratchpadControls
            calcSpaceHeight={calcSpaceHeight}
            isCollapsed={isScratchpadCollapsed || calcSpaceHeight === 0}
            onToggleCollapse={() => {
              if (calcSpaceHeight === 0) updateCalcHeight(DEFAULT_CALC_SPACE_HEIGHT);
              else setIsScratchpadCollapsed((previous) => !previous);
            }}
            isSavingNotes={isSavingNotes}
            syncStatus={work?.syncStatus ?? (owned.state&&<><span role="status" aria-atomic="true">{owned.state.restoring?'還原本機草稿…':owned.state.storageFailed?'本機儲存失敗':owned.state.status==='conflict'?'版本待核對':owned.state.status==='error'?'同步失敗':owned.state.status==='saving'?'正在同步存檔…':owned.state.status==='pending'?'本機已保存，等待同步…':'支援即時打字'}</span>{owned.state.status==='error'&&(!owned.state.storageFailed||owned.controller?.pending())&&<button type="button" onClick={owned.controller?.retry} className="text-text-muted underline underline-offset-2">重試同步</button>}</>)}
            readOnly={workspaceReadOnly}
            onUpdateCalcHeight={updateCalcHeight}
          />
        )}

        {/* Typed Notes & Calculation Summary Section (Auto-resizing) */}
        <div hidden={!notesVisible}>
        <TextareaAutosize
          ref={notesRef}
          onCompositionStart={()=>beginWorkInteraction(compositionToken.current)}
          onCompositionEnd={()=>endWorkInteraction(compositionToken.current)}
          onBlur={()=>endWorkInteraction(compositionToken.current)}
          key={editorVersion}
          aria-label={work?.notesLabel||'本題筆記'}
          value={typedNotes}
          onChange={(e) => handleTypedNotesChange(e.target.value)}
          disabled={workspaceReadOnly}
          placeholder="在此輸入本題的核心觀念、易錯陷阱、解題口訣或公式筆記..."
          minRows={2}
          maxRows={12}
          className="w-full mt-3 p-2.5 rounded-xl bg-surface border border-border-subtle text-xs text-text-main placeholder:text-text-muted focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary transition-all resize-none leading-relaxed"
        />
        {work?.referenceNotes}
        </div>

        {work?.afterNotes}
        {owned.state&&(owned.state.status==='conflict'||owned.state.status==='error')&&<div className="mt-3 space-y-2 text-xs text-text-muted">
          <p role="alert">{owned.state.error}{!owned.state.storageFailed&&' 本機草稿會在重新整理後還原。'}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={()=>downloadWorkDraft(owned.state!.ink,owned.state!.notes)} className="rounded-xl border border-border-subtle px-3 py-2">下載本機作業</button>
            {owned.state.status==='conflict'&&<button type="button" disabled={isReloading} onClick={()=>void handleReloadProblem()} className="rounded-xl border border-border-subtle px-3 py-2">核對雲端版本</button>}
          </div>
        </div>}
        {/* Bottom Footer Actions */}
        <ProblemCardFooter
          problem={problem}
          isResolved={isResolved}
          busy={completing}
          readOnly={readOnly}
          onAddToCollection={onAddToCollection}
          actions={work?.footerActions}
          onToggleArchive={handleToggleArchive}
          onToggleStatus={() => void completeCorrection()}
        />
      </div>

      {/* Non-blocking Confirm Delete Modal */}
      <ConfirmModal
        isOpen={isDeleteModalOpen}
        title="刪除錯題"
        message="確定要刪除這張錯題與所有手寫筆跡嗎？刪除後無法復原。"
        confirmText={isDeleting ? '正在刪除...' : '確定刪除'}
        cancelText="取消"
        isDestructive={true}
        onConfirm={confirmDelete}
        onCancel={() => setIsDeleteModalOpen(false)}
      />

      {/* Lightbox Modal */}
      <ImageViewerModal
        isOpen={isLightboxOpen}
        imageUrl={imageUrl}
        onClose={() => setIsLightboxOpen(false)}
      />

      {/* Share Modal */}
      <ShareModal
        isOpen={isShareModalOpen}
        problemId={problem.id}
        canCreate={!problem.id.startsWith('temp_')}
        blockedReason={problem.id.startsWith('temp_')?'請先將題目同步至雲端，再建立分享連結。':isSavingInk||isSavingNotes||owned.controller?.pending()||owned.state?.restoring?'請先完成作業同步，再建立分享連結。':''}
        beforeCreate={async()=>{if(!navigator.onLine)throw new Error('需要連線才能建立分享');if(owned.controller?.pending())throw new Error('此題還有未同步作業');const drafts=await getQueuedDraws();if(drafts.some(d=>d.id===problem.id))throw new Error('此題還有未同步作業，請完成同步後再分享。');}}
        onClose={() => setIsShareModalOpen(false)}
      />
      {cloudWork&&owned.state&&<WorkConflictDialog questionLabel={`${problemCode} · ${problem.source||'題目'}`} localInk={owned.state.ink} localNotes={owned.state.notes}
        cloudInk={itemInk(cloudWork)} cloudNotes={cloudWork.typed_notes||''}
        onClose={()=>setCloudWork(null)}
        onCloud={async()=>{const fresh=await owned.controller!.loadCloud();
          if(!sameWork(itemInk(fresh),itemInk(cloudWork))||(fresh.typed_notes||'')!==(cloudWork.typed_notes||'')){setCloudWork(fresh);throw Error('雲端作業已更新，請重新確認兩個版本。');}
          owned.controller!.adoptCloud(fresh);updateProblemInStore(problem.id,fresh);setCloudWork(null);}}
        onLocal={async()=>{const fresh=await owned.controller!.loadCloud();
          if(!sameWork(itemInk(fresh),itemInk(cloudWork))||(fresh.typed_notes||'')!==(cloudWork.typed_notes||'')){setCloudWork(fresh);throw Error('雲端作業已更新，請重新確認兩個版本。');}
          owned.controller!.keepLocal(fresh);setCloudWork(null);}}/>}
    </div>
  );
};
