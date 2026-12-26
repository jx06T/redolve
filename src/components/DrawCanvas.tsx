import React, { useRef, useEffect, useState, useCallback, useImperativeHandle } from 'react';
import getStroke from 'perfect-freehand';
import { DrawData, Stroke, EraserMask } from '../types';
import { useStore } from '../store/useStore';
import { DEFAULT_CALC_SPACE_HEIGHT, DEFAULT_BASE_WIDTH } from '../config/constants';
import { getStrokeOptions } from '../utils/strokeOptions';
import { activateDrawingCanvas, registerDrawingCommands } from '../services/drawingCommands';
import {beginWorkInteraction,endWorkInteraction} from '../services/workInteraction';
import {rebaseInkHistory} from '../services/workMerge';

export interface CanvasCommands {
  undo: () => boolean;
  redo: () => boolean;
  clear: () => boolean;
}

interface DrawCanvasProps {
  commandsRef?: React.Ref<CanvasCommands>;
  promptHeight?: number;
  onSurfaceTap?: (clientX: number, clientY: number) => boolean;
  onClearDrawData?: (drawData: DrawData) => void;
  initialDrawData?: DrawData | string | null;
  readOnly?: boolean;
  inkVisible?: boolean;
  calcSpaceHeight?: number;
  onSaveDrawData?: (drawData: DrawData) => void;
  onSaveErasedDrawData?: (drawData: DrawData) => void;
  onExpandSpace?: (addedHeight: number) => void;
  activeTool?: 'pen' | 'highlighter' | 'eraser';
  activeColor?: string;
  activeWidth?: number;
  isEraserActive?: boolean;
}

function getSvgPathFromStroke(strokePoints: number[][]): string {
  if (!strokePoints || strokePoints.length === 0) return '';
  const d = strokePoints.reduce(
    (acc, [x0, y0], i, arr) => {
      if (i === 0) return `M ${x0},${y0}`;
      const [x1, y1] = arr[i - 1];
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      return `${acc} Q ${x1},${y1} ${mx},${my}`;
    },
    ''
  );
  return d;
}

function parseDrawData(raw: DrawData | string | null | undefined): {
  strokes: Stroke[];
  eraserMasks: EraserMask[];
  calcSpaceHeight?: number;
  baseWidth?: number;
  baseHeight?: number;
} {
  if (!raw) return { strokes: [], eraserMasks: [] };
  try {
    const parsed: DrawData = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const strokes = Array.isArray(parsed?.strokes) ? parsed.strokes : [];
    const eraserMasks = Array.isArray(parsed?.eraserMasks) ? parsed.eraserMasks : [];
    const legacyBaseWidth = strokes.length > 0 || eraserMasks.length > 0 ? DEFAULT_BASE_WIDTH : undefined;
    return {
      strokes,
      eraserMasks,
      calcSpaceHeight: typeof parsed?.calcSpaceHeight === 'number' ? parsed.calcSpaceHeight : undefined,
      baseWidth: typeof parsed?.baseWidth === 'number' && parsed.baseWidth > 0 ? parsed.baseWidth : legacyBaseWidth,
      baseHeight: typeof parsed?.baseHeight === 'number' && parsed.baseHeight > 0 ? parsed.baseHeight : undefined,
    };
  } catch {
    return { strokes: [], eraserMasks: [] };
  }
}

function getEraserRadius(width: number): number {
  return width <= 1 ? 6 : width <= 2 ? 11 : 25;
}

function computeScale(strokesList: Stroke[], currentWidth: number, storedBaseWidth?: number): number {
  if (storedBaseWidth && storedBaseWidth > 0 && currentWidth > 0) {
    return currentWidth / storedBaseWidth;
  }
  // Check if legacy strokes exceed current canvas width (e.g. drawn on iPad 1024 / desktop)
  if (currentWidth > 0 && strokesList.length > 0) {
    let maxX = 0;
    for (const s of strokesList) {
      if (s.points) {
        for (const pt of s.points) {
          if (pt && pt[0] > maxX) maxX = pt[0];
        }
      }
    }
    if (maxX > currentWidth) {
      const inferred = maxX > 900 ? 1024 : maxX > 700 ? 800 : maxX + 20;
      return currentWidth / inferred;
    }
  }
  return 1.0;
}

export const DrawCanvas: React.FC<DrawCanvasProps> = ({
  commandsRef,
  promptHeight,
  onSurfaceTap,
  onClearDrawData,
  initialDrawData,
  readOnly = false,
  inkVisible = true,
  calcSpaceHeight = DEFAULT_CALC_SPACE_HEIGHT,
  onSaveDrawData,
  onSaveErasedDrawData,
  activeTool = 'pen',
  activeColor = '#6366F1',
  activeWidth = 2,
  isEraserActive = false,
}) => {
  const { pencilDetected, setPencilDetected, allowTouchDrawing } = useStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [isVisible, setIsVisible] = useState<boolean>(false);
  const [canvasHeight, setCanvasHeight] = useState<number>(400);
  const [canvasWidth, setCanvasWidth] = useState<number>(800);

  const initialParsed = React.useMemo(() => parseDrawData(initialDrawData), [initialDrawData]);
  const tap = useRef<{ id: number; x: number; y: number } | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>(() => initialParsed.strokes);
  const [eraserMasks, setEraserMasks] = useState<EraserMask[]>(() => initialParsed.eraserMasks);
  const [baseWidth, setBaseWidth] = useState<number | undefined>(initialParsed.baseWidth);
  const [baseHeight, setBaseHeight] = useState<number | undefined>(initialParsed.baseHeight);
  const [currentPoints, setCurrentPoints] = useState<[number, number, number][]>([]);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const [eraserCursorPos, setEraserCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [isHoveringEraser, setIsHoveringEraser] = useState<boolean>(false);
  const [isErasingLive, setIsErasingLive] = useState<boolean>(false);

  type Snapshot = {strokes: Stroke[]; eraserMasks: EraserMask[]};
  const undoStackRef = useRef<Snapshot[]>([]);
  const redoStackRef = useRef<Snapshot[]>([]);
  const erasingStartRef = useRef<Snapshot | null>(null);
  const drawingActiveRef = useRef(false);
  const interactionToken=useRef({});
  useEffect(()=>()=>endWorkInteraction(interactionToken.current),[]);
  const gestureTimerRef = useRef<number | null>(null);
  const pendingTouchCountRef = useRef<number>(0);

  const isErasingRef = useRef<boolean>(false);
  const hasErasedChangeRef = useRef<boolean>(false);
  const isMultiTouchGestureRef = useRef<boolean>(false);
  const lastUndoTimestampRef = useRef<number>(0);
  const calcSpaceHeightRef = useRef<number>(calcSpaceHeight);
  calcSpaceHeightRef.current = calcSpaceHeight;

  const strokesRef = useRef<Stroke[]>(strokes);
  strokesRef.current = strokes;
  const eraserMasksRef = useRef<EraserMask[]>(eraserMasks);
  eraserMasksRef.current = eraserMasks;
  const canvasHeightRef = useRef<number>(canvasHeight);
  canvasHeightRef.current = canvasHeight;
  const canvasWidthRef = useRef<number>(canvasWidth);
  canvasWidthRef.current = canvasWidth;
  const baseWidthRef = useRef<number | undefined>(baseWidth);
  baseWidthRef.current = baseWidth;
  const baseHeightRef = useRef<number | undefined>(baseHeight);
  baseHeightRef.current = baseHeight;

  const lastSavedDataJsonRef = useRef<string>(
    typeof initialDrawData === 'string' ? initialDrawData : JSON.stringify(initialDrawData || {})
  );

  // Sync Initial Draw Data from parent (only if changed from external source)
  useEffect(() => {
    const currentJson = typeof initialDrawData === 'string' ? initialDrawData : JSON.stringify(initialDrawData || {});
    if (currentJson && currentJson !== lastSavedDataJsonRef.current) {
      const before=parseDrawData(lastSavedDataJsonRef.current);
      lastSavedDataJsonRef.current = currentJson;
      const parsed = parseDrawData(initialDrawData);
      const rebase=(snapshots:Snapshot[])=>{
        const rebased=snapshots.map(snapshot=>rebaseInkHistory(before,parsed,snapshot));
        return rebased.some(snapshot=>snapshot===null)?[]:rebased as Snapshot[];
      };
      undoStackRef.current = rebase(undoStackRef.current);
      redoStackRef.current = rebase(redoStackRef.current);
      allowFallbackUndoRef.current=false;
      strokesRef.current=parsed.strokes;eraserMasksRef.current=parsed.eraserMasks;
      setStrokes(parsed.strokes);
      setEraserMasks(parsed.eraserMasks);
      if (parsed.baseWidth) {
        baseWidthRef.current = parsed.baseWidth;
        setBaseWidth(parsed.baseWidth);
      }
      if (parsed.baseHeight) {
        baseHeightRef.current = parsed.baseHeight;
        setBaseHeight(parsed.baseHeight);
      }
    }
  }, [initialDrawData]);

  // Sync canvas pixel dimensions to container dimensions dynamically
  useEffect(() => {
    if (!containerRef.current) return;
    const updateSize = () => {
      if (containerRef.current) {
        const w = containerRef.current.clientWidth || 800;
        const h = containerRef.current.clientHeight || 400;
        setCanvasWidth(w);
        setCanvasHeight(h);
      }
    };
    updateSize();

    const resizeObserver = new ResizeObserver(() => updateSize());
    resizeObserver.observe(containerRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  // Viewport-Only Canvas Mount (IntersectionObserver)
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          setIsVisible(entry.isIntersecting);
        });
      },
      { threshold: 0.05 }
    );

    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => observer.disconnect();
  }, []);

  // Compute current responsive scale factor
  const scale = computeScale(strokes, canvasWidth, baseWidth);

  // Save Emitter Helper
  const emitSave = useCallback(
    (
      updatedStrokes: Stroke[],
      updatedErasers: EraserMask[] = eraserMasksRef.current,
      reason: 'draw' | 'erase' | 'clear' = 'draw'
    ) => {
      const activeBaseW = baseWidthRef.current || canvasWidthRef.current || DEFAULT_BASE_WIDTH;
      const activeBaseH = baseHeightRef.current || canvasHeightRef.current || 600;
      const fallbackCalcHeight = typeof calcSpaceHeightRef.current === 'number' ? calcSpaceHeightRef.current : DEFAULT_CALC_SPACE_HEIGHT;
      const payload: DrawData = {
        strokes: updatedStrokes,
        eraserMasks: updatedErasers,
        baseWidth: activeBaseW,
        baseHeight: activeBaseH,
        calcSpaceHeight: fallbackCalcHeight,
        promptHeight,
        expansions: [{ addedHeight: fallbackCalcHeight, atY: canvasHeightRef.current }],
      };
      lastSavedDataJsonRef.current = JSON.stringify(payload);
      const handler = reason === 'erase' ? onSaveErasedDrawData : reason === 'clear' ? onClearDrawData : undefined;
      (handler ?? onSaveDrawData)?.(payload);
    },
    [onSaveDrawData, onSaveErasedDrawData, onClearDrawData, promptHeight]
  );

  const rememberChange = (snapshot: Snapshot) => {
    undoStackRef.current = [...undoStackRef.current.slice(-99), snapshot];
    redoStackRef.current = [];
  };
  const allowFallbackUndoRef=useRef(true);
  const changeHistory = (direction: 'undo' | 'redo') => {
    if(readOnly || !inkVisible || drawingActiveRef.current)return false;
    const current = {strokes: strokesRef.current, eraserMasks: eraserMasksRef.current};
    const from = direction==='undo'?undoStackRef:redoStackRef;
    const to = direction==='undo'?redoStackRef:undoStackRef;
    // Keep the existing gesture's ability to remove previously saved strokes.
    const next = from.current.pop() || (direction==='undo' && allowFallbackUndoRef.current && current.strokes.length
      ? {...current, strokes: current.strokes.slice(0,-1)} : undefined);
    if(!next)return false;
    to.current = [...to.current.slice(-99), current];
    strokesRef.current = next.strokes;
    eraserMasksRef.current = next.eraserMasks;
    setStrokes(next.strokes); setEraserMasks(next.eraserMasks);
    emitSave(next.strokes, next.eraserMasks);
    return true;
  };
  const historyRef = useRef(changeHistory); historyRef.current = changeHistory;
  useImperativeHandle(commandsRef, () => ({
    undo: () => changeHistory('undo'),
    redo: () => changeHistory('redo'),
    clear: () => {
      if (readOnly || !inkVisible || drawingActiveRef.current || !strokesRef.current.length) return false;
      rememberChange({ strokes: strokesRef.current, eraserMasks: eraserMasksRef.current });
      strokesRef.current = [];
      eraserMasksRef.current = [];
      setStrokes([]);
      setEraserMasks([]);
      emitSave([], [], 'clear');
      return true;
    },
  }));
  useEffect(()=>{
    const element=containerRef.current;
    if(!element || !isVisible || readOnly || !inkVisible)return;
    return registerDrawingCommands(element, {
      undo:()=>historyRef.current('undo'), redo:()=>historyRef.current('redo'),
    });
  },[isVisible,readOnly,inkVisible]);

  // Keyboard and touch gestures operate on the same vector history.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || readOnly || !inkVisible) return;

    const handleTouchStart = (e: TouchEvent) => {
      const touchList = Array.from(e.touches);
      const targetTouchList = Array.from(e.targetTouches);
      const hasStylus = touchList.some((t: any) => t.touchType === 'stylus');
      if (hasStylus || isEraserActive) {
        if (hasStylus) e.preventDefault();
        return;
      }

      const count = Math.max(targetTouchList.length, touchList.length);

      // 關鍵修正：如果允許手指繪圖，且是單指，必須 preventDefault 防止 iOS Safari 在 overflow 容器中滑動
      if (allowTouchDrawing && count === 1 && !hasStylus) {
        e.preventDefault();
      }

      if (count >= 2 && count <= 3) {
        e.preventDefault();
        if(erasingStartRef.current && hasErasedChangeRef.current)rememberChange(erasingStartRef.current);
        erasingStartRef.current = null;
        isMultiTouchGestureRef.current = true;
        setIsDrawing(false);
        drawingActiveRef.current = false;
        setCurrentPoints([]);
        isErasingRef.current = false;
        setIsErasingLive(false);
        hasErasedChangeRef.current = false;

        pendingTouchCountRef.current = count;

        // 每次有新手指落下就重新計時,等手指數穩定下來才動作
        if (gestureTimerRef.current) {
          window.clearTimeout(gestureTimerRef.current);
        }
        gestureTimerRef.current = window.setTimeout(() => {
          gestureTimerRef.current = null;
          const finalCount = pendingTouchCountRef.current;
          const now = Date.now();
          if (now - lastUndoTimestampRef.current <= 350) return;
          lastUndoTimestampRef.current = now;

          activateDrawingCanvas(container);
          if(finalCount===2)historyRef.current('undo');
          else if(finalCount===3)historyRef.current('redo');
        }, 50);
      } else if (count > 3) {
        isMultiTouchGestureRef.current = true;
        setIsDrawing(false);
        setCurrentPoints([]);
        if (gestureTimerRef.current) {
          window.clearTimeout(gestureTimerRef.current);
          gestureTimerRef.current = null;
        }
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.targetTouches.length === 0) {
        // Reset multi-touch gesture lock once all fingers leave canvas
        setTimeout(() => {
          isMultiTouchGestureRef.current = false;
        }, 80);
      }
    };

    container.addEventListener('touchstart', handleTouchStart, { passive: false });
    container.addEventListener('touchend', handleTouchEnd, { passive: true });
    container.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    return () => {
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchend', handleTouchEnd);
      container.removeEventListener('touchcancel', handleTouchEnd);
      if (gestureTimerRef.current) {
        window.clearTimeout(gestureTimerRef.current);
      }
    };
  }, [readOnly, inkVisible, isEraserActive, allowTouchDrawing]);

  // Partial Vector Stroke Eraser: splits stroke into sub-strokes around the eraser circle
  const lastErasePosRef = useRef<{ x: number; y: number } | null>(null);

  const eraseAt = useCallback((screenX: number, screenY: number) => {
    const currentScale = computeScale(strokesRef.current, canvasWidthRef.current, baseWidthRef.current);
    const baseX = screenX / currentScale;
    const baseY = screenY / currentScale;
    const baseEraserRadius = getEraserRadius(activeWidth);
    const eraserRadius = baseEraserRadius / currentScale;
    const eraserRadiusSq = eraserRadius * eraserRadius;

    const prevList = strokesRef.current;
    if (prevList.length === 0) return;

    let hasAnyChange = false;
    const nextStrokes: Stroke[] = [];

    for (let sIdx = 0; sIdx < prevList.length; sIdx++) {
      const stroke = prevList[sIdx];
      if (!stroke.points || stroke.points.length === 0) {
        hasAnyChange = true;
        continue;
      }

      // 1. Quick bounding box rejection
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < stroke.points.length; i++) {
        const pt = stroke.points[i];
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
      }

      if (
        baseX < minX - eraserRadius ||
        baseX > maxX + eraserRadius ||
        baseY < minY - eraserRadius ||
        baseY > maxY + eraserRadius
      ) {
        nextStrokes.push(stroke);
        continue;
      }

      // 2. Check if any point or segment is touched by eraser
      let isTouched = false;
      for (let i = 0; i < stroke.points.length; i++) {
        const [px, py] = stroke.points[i];
        const dx = px - baseX;
        const dy = py - baseY;
        if (dx * dx + dy * dy <= eraserRadiusSq) {
          isTouched = true;
          break;
        }
      }

      if (!isTouched) {
        for (let i = 0; i < stroke.points.length - 1; i++) {
          const [x1, y1] = stroke.points[i];
          const [x2, y2] = stroke.points[i + 1];
          const lineLenSq = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
          if (lineLenSq === 0) continue;
          const t = Math.max(0, Math.min(1, ((baseX - x1) * (x2 - x1) + (baseY - y1) * (y2 - y1)) / lineLenSq));
          const projX = x1 + t * (x2 - x1);
          const projY = y1 + t * (y2 - y1);
          const distSq = (baseX - projX) * (baseX - projX) + (baseY - projY) * (baseY - projY);
          if (distSq <= eraserRadiusSq) {
            isTouched = true;
            break;
          }
        }
      }

      if (!isTouched) {
        nextStrokes.push(stroke);
        continue;
      }

      // 3. Stroke was touched: densify points along line segments for crisp vector cutting
      hasAnyChange = true;
      const stepSize = Math.max(2, eraserRadius * 0.35);
      const densifiedPoints: [number, number, number][] = [];
      for (let i = 0; i < stroke.points.length; i++) {
        densifiedPoints.push(stroke.points[i]);
        if (i < stroke.points.length - 1) {
          const [x1, y1, p1] = stroke.points[i];
          const [x2, y2, p2] = stroke.points[i + 1];
          const dist = Math.hypot(x2 - x1, y2 - y1);
          if (dist > stepSize) {
            const steps = Math.min(12, Math.ceil(dist / stepSize));
            for (let s = 1; s < steps; s++) {
              const t = s / steps;
              densifiedPoints.push([
                x1 + (x2 - x1) * t,
                y1 + (y2 - y1) * t,
                p1 + (p2 - p1) * t,
              ]);
            }
          }
        }
      }

      // 4. Split into sub-stroke chunks of points outside the eraser circle
      let currentChunk: [number, number, number][] = [];
      for (let i = 0; i < densifiedPoints.length; i++) {
        const pt = densifiedPoints[i];
        const dx = pt[0] - baseX;
        const dy = pt[1] - baseY;
        const isInside = dx * dx + dy * dy <= eraserRadiusSq;

        if (!isInside) {
          currentChunk.push(pt);
        } else {
          if (currentChunk.length > 0) {
            const finalChunk: [number, number, number][] = currentChunk.length === 1
              ? [currentChunk[0], [currentChunk[0][0] + 0.1, currentChunk[0][1] + 0.1, currentChunk[0][2]]]
              : currentChunk;
            nextStrokes.push({
              ...stroke,
              id:crypto.randomUUID(),
              points: finalChunk,
            });
            currentChunk = [];
          }
        }
      }

      if (currentChunk.length > 0) {
        const finalChunk: [number, number, number][] = currentChunk.length === 1
          ? [currentChunk[0], [currentChunk[0][0] + 0.1, currentChunk[0][1] + 0.1, currentChunk[0][2]]]
          : currentChunk;
        nextStrokes.push({
          ...stroke,
          id:crypto.randomUUID(),
          points: finalChunk,
        });
      }
    }

    if (hasAnyChange) {
      strokesRef.current = nextStrokes;
      setStrokes(nextStrokes);
      hasErasedChangeRef.current = true;
    }
  }, [activeWidth]);

  // Continuous drag eraser with linear interpolation to prevent gaps on fast swipes
  const performErase = useCallback((screenX: number, screenY: number) => {
    if (lastErasePosRef.current) {
      const dx = screenX - lastErasePosRef.current.x;
      const dy = screenY - lastErasePosRef.current.y;
      const dist = Math.hypot(dx, dy);
      const baseEraserRadius = getEraserRadius(activeWidth);
      const stepSize = Math.max(3, baseEraserRadius * 0.4);
      if (dist > stepSize) {
        const steps = Math.min(24, Math.ceil(dist / stepSize));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          eraseAt(
            lastErasePosRef.current.x + dx * t,
            lastErasePosRef.current.y + dy * t
          );
        }
      } else {
        eraseAt(screenX, screenY);
      }
    } else {
      eraseAt(screenX, screenY);
    }
    lastErasePosRef.current = { x: screenX, y: screenY };
  }, [eraseAt, activeWidth]);

  const pan = promptHeight === undefined ? 'pan-y' : 'pan-x pan-y';
  const touchAction = readOnly || !allowTouchDrawing ? pan : 'none';

  // Pointer Event Handlers (PointerType Separation & Stylus Precision)
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || !inkVisible) return;
    // A stylus always annotates text. Only an unmoved mouse/finger can activate a row.
    tap.current = onSurfaceTap && e.isPrimary && e.button === 0 && e.pointerType !== 'pen' && activeTool !== 'eraser' && !isEraserActive
      ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;

    // Hardware stylus eraser tip / side button detection (e.buttons === 32 or pointerType === 'eraser')
    const isHardwareEraser = e.buttons === 32 || (e as any).pointerType === 'eraser' || e.button === 5;
    const isEffectiveEraser = isEraserActive || activeTool === 'eraser' || isHardwareEraser;

    // Detect Apple Pencil / Stylus input / Mouse input
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
      if (!pencilDetected && e.pointerType === 'pen') {
        setPencilDetected(true);
      }
      isMultiTouchGestureRef.current = false;
      if (e.pointerType === 'pen') {
        canvasRef.current!.style.touchAction = 'none';
      }
    } else if (e.pointerType === 'touch') {
      if (!allowTouchDrawing) {
        return;
      }

      // 如果允許手指繪圖，手指按下的瞬間必須鎖定滾動，否則會邊畫邊滑動
      if (allowTouchDrawing) {
        //canvasRef.current!.style.touchAction = 'none';
      }

      // 攔截多指操作
      if (!e.isPrimary || isMultiTouchGestureRef.current) {
        isMultiTouchGestureRef.current = true;
        setIsDrawing(false);
        setCurrentPoints([]);
        return;
      }
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    if(containerRef.current)activateDrawingCanvas(containerRef.current);
    drawingActiveRef.current = true;
    beginWorkInteraction(interactionToken.current);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture fails
    }

    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * canvas.clientWidth / rect.width;
    const y = (e.clientY - rect.top) * canvas.clientHeight / rect.height;
    const pressure = e.pressure || 0.5;

    // Initialize baseWidth if first time drawing
    if (!baseWidthRef.current || (promptHeight && !initialParsed.baseWidth && !strokesRef.current.length)) {
      baseWidthRef.current = canvasWidth;
      baseHeightRef.current = canvasHeight;
      setBaseWidth(canvasWidth);
      setBaseHeight(canvasHeight);
    }

    if (isEffectiveEraser) {
      erasingStartRef.current = {strokes: strokesRef.current, eraserMasks: eraserMasksRef.current};
      isErasingRef.current = true;
      setIsErasingLive(true);
      setEraserCursorPos({ x, y });
      hasErasedChangeRef.current = false;
      lastErasePosRef.current = { x, y };
      eraseAt(x, y);
    } else {
      setIsDrawing(true);
      setCurrentPoints([[x, y, pressure]]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || !inkVisible) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * canvas.clientWidth / rect.width;
    const y = (e.clientY - rect.top) * canvas.clientHeight / rect.height;
    if (tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) > 5) tap.current = null;

    const isEffectiveEraser = isEraserActive || activeTool === 'eraser';

    // 關鍵修正：如果是手指，且不是橡皮擦，也沒有允許手指繪圖，才忽略 move 事件
    if (e.pointerType === 'touch' && !allowTouchDrawing) {
      return;
    }

    if (isEffectiveEraser) {
      setEraserCursorPos({ x, y });
      setIsHoveringEraser(true);
    }

    if (isErasingRef.current) {
      performErase(x, y);
      return;
    }

    if (!isDrawing) return;
    const pressure = e.pressure || 0.5;
    setCurrentPoints((prev) => [...prev, [x, y, pressure]]);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = tap.current;
    tap.current = null;
    drawingActiveRef.current = false;
    endWorkInteraction(interactionToken.current);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    lastErasePosRef.current = null;
    setIsErasingLive(false);
    if (e.pointerType === 'pen') {
      e.currentTarget.style.touchAction = touchAction;
    }

    if (isErasingRef.current) {
      isErasingRef.current = false;
      if (hasErasedChangeRef.current) {
        if(erasingStartRef.current)rememberChange(erasingStartRef.current);
        emitSave(strokesRef.current, eraserMasksRef.current, 'erase');
        hasErasedChangeRef.current = false;
      }
      erasingStartRef.current = null;
      return;
    }

    // Ignore commit if a multi-touch gesture was detected
    if (isMultiTouchGestureRef.current) {
      setIsDrawing(false);
      setCurrentPoints([]);
      return;
    }

    if (start?.id === e.pointerId && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= 5
      && onSurfaceTap?.(start.x, start.y)) {
      setIsDrawing(false);
      setCurrentPoints([]);
      return;
    }
    if (!isDrawing) return;
    setIsDrawing(false);

    if (currentPoints.length > 0) {
      const currentScale = computeScale(strokesRef.current, canvasWidth, baseWidthRef.current);
      const opts = getStrokeOptions(activeTool, activeWidth);

      // Convert captured screen points to base coordinate space
      const basePoints: [number, number, number][] = currentScale === 1.0
        ? currentPoints
        : currentPoints.map(([px, py, pr]) => [px / currentScale, py / currentScale, pr]);

      const newStroke: Stroke = {
        id:crypto.randomUUID(),
        color: activeColor,
        width: activeWidth,
        points: basePoints,
        tool: activeTool === 'highlighter' ? 'highlighter' : 'pen',
        opacity: opts.opacity,
      };

      const nextStrokes = [...strokesRef.current, newStroke];
      rememberChange({strokes: strokesRef.current, eraserMasks: eraserMasksRef.current});
      strokesRef.current = nextStrokes;
      setStrokes(nextStrokes);
      setCurrentPoints([]);
      emitSave(nextStrokes);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    tap.current = null;
    drawingActiveRef.current = false;
    endWorkInteraction(interactionToken.current);
    if(erasingStartRef.current && hasErasedChangeRef.current) {
      rememberChange(erasingStartRef.current);
      emitSave(strokesRef.current, eraserMasksRef.current, 'erase');
    }
    erasingStartRef.current = null;
    hasErasedChangeRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    lastErasePosRef.current = null;
    setIsDrawing(false);
    setCurrentPoints([]);
    isErasingRef.current = false;
    setIsErasingLive(false);
    if (e.pointerType === 'pen') {
      e.currentTarget.style.touchAction = touchAction;
    }
  };

  const handlePointerLeave = () => {
    setIsHoveringEraser(false);
  };

  // Render Canvas Context
  useEffect(() => {
    if (!isVisible || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!inkVisible) return; // Hide Ink Toggle

    const currentScale = computeScale(strokes, canvasWidth, baseWidth);

    // Render Completed Strokes with dynamic scale factor
    strokes.forEach((stroke) => {
      if (!stroke.points || stroke.points.length === 0) return;
      const toolType = stroke.tool === 'highlighter' ? 'highlighter' : 'pen';
      const opts = getStrokeOptions(toolType, stroke.width);

      const scaledPoints = currentScale === 1.0
        ? stroke.points
        : stroke.points.map(([px, py, pr]) => [px * currentScale, py * currentScale, pr] as [number, number, number]);

      const strokePoints = getStroke(scaledPoints, {
        size: opts.size * currentScale,
        thinning: opts.thinning,
        smoothing: opts.smoothing,
        streamline: opts.streamline,
      });

      const pathData = getSvgPathFromStroke(strokePoints);
      if (pathData) {
        ctx.save();
        ctx.fillStyle = stroke.color;
        ctx.globalAlpha = stroke.opacity ?? opts.opacity;
        const path = new Path2D(pathData);
        ctx.fill(path);
        ctx.restore();
      }
    });

    // Render Live In-progress Stroke
    if (currentPoints.length > 0) {
      const effectiveTool = isEraserActive ? 'eraser' : activeTool;
      const opts = getStrokeOptions(effectiveTool, activeWidth);
      const liveStrokePoints = getStroke(currentPoints, {
        size: opts.size * currentScale,
        thinning: opts.thinning,
        smoothing: opts.smoothing,
        streamline: opts.streamline,
      });
      const pathData = getSvgPathFromStroke(liveStrokePoints);
      if (pathData) {
        ctx.save();
        ctx.fillStyle = activeColor;
        ctx.globalAlpha = opts.opacity;
        const path = new Path2D(pathData);
        ctx.fill(path);
        ctx.restore();
      }
    }
  }, [isVisible, inkVisible, strokes, currentPoints, activeColor, activeWidth, activeTool, isEraserActive, canvasHeight, canvasWidth, baseWidth]);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full overflow-hidden"
      style={{
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
      }}
    >
      {isVisible ? (
        <>
          <canvas
            ref={canvasRef}
            width={canvasWidth}
            height={canvasHeight}
            style={{
              touchAction,
              WebkitTouchCallout: 'none',
              WebkitUserSelect: 'none',
              userSelect: 'none',
            }}
            className={`w-full h-full select-none ${readOnly || !inkVisible
              ? 'pointer-events-none'
              : isEraserActive || activeTool === 'eraser'
                ? 'cursor-none'
                : 'cursor-crosshair'
              }`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onPointerLeave={handlePointerLeave}
          />
          {/* Visual Eraser Indicator Ring */}
          {!readOnly && inkVisible && (isErasingLive || (isHoveringEraser && (isEraserActive || activeTool === 'eraser'))) && eraserCursorPos && (
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-status-eraser/70 bg-status-eraser/15 transition-none z-20"
              style={{
                left: eraserCursorPos.x,
                top: eraserCursorPos.y,
                width: getEraserRadius(activeWidth) * 2,
                height: getEraserRadius(activeWidth) * 2,
              }}
            />
          )}
        </>
      ) : (
        /* Static SVG Snapshot fallback for unmounted canvas */
        <svg className="w-full h-full pointer-events-none">
          {inkVisible &&
            strokes.map((stroke, i) => {
              if (!stroke.points || stroke.points.length === 0) return null;
              const toolType = stroke.tool === 'highlighter' ? 'highlighter' : 'pen';
              const opts = getStrokeOptions(toolType, stroke.width);
              const scaledPoints = scale === 1.0
                ? stroke.points
                : stroke.points.map(([px, py, pr]) => [px * scale, py * scale, pr] as [number, number, number]);

              const strokePoints = getStroke(scaledPoints, {
                size: opts.size * scale,
                thinning: opts.thinning,
                smoothing: opts.smoothing,
                streamline: opts.streamline,
              });
              const d = getSvgPathFromStroke(strokePoints);
              return <path key={i} d={d} fill={stroke.color} opacity={stroke.opacity ?? opts.opacity} />;
            })}
        </svg>
      )}
    </div>
  );
};
