import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  RenderingCancelledException,
  TextLayer,
  type PageViewport,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/api';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  BoxSelect,
  Check,
  Eraser,
  Highlighter,
  Info,
  Loader2,
  Minus,
  PenTool,
  Pencil,
  Pipette,
  Plus,
  RotateCcw,
  TextCursorInput,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import type {
  DetectedTextItem,
  EditedTextItem,
  EditorToolMode,
  FreehandPath,
  HighlightBox,
  ImageStamp,
  NormalizedRect,
  PageState,
  RedactionBox,
  SelectedOverlayRef,
  TextOverlay,
} from '../types/pdf';
import {
  extractPageTextItems,
  getContrastingTextHex,
} from '../utils/pdfTextExtractor';
import { clampNormalizedRect } from '../utils/pdfValidation';
import {
  applyDeltaToSelection,
  cloneGroupSelection,
  collectItemsInMarquee,
  countGroupSelection,
  createEmptyGroupSelection,
  deleteGroupSelectionItems,
  mergeGroupSelections,
  type GroupSelectionState,
} from '../utils/groupSelection';
import { CropOverlay } from './CropOverlay';

interface EditorCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageState: PageState;
  zoom: number;
  toolMode: EditorToolMode;
  onChangeToolMode: (mode: EditorToolMode) => void;
  selectedOverlay: SelectedOverlayRef;
  onSelectOverlay: (ref: SelectedOverlayRef) => void;
  onAddTextOverlay: (overlay: TextOverlay) => void;
  onUpdateTextOverlay: (id: string, patch: Partial<TextOverlay>) => void;
  onDeleteTextOverlay: (id: string) => void;
  onAddRedaction: (box: RedactionBox) => void;
  onUpdateRedaction: (id: string, patch: Partial<RedactionBox>) => void;
  onDeleteRedaction: (id: string) => void;
  onUpsertEditedText: (item: EditedTextItem) => void;
  onResetEditedText: (id: string) => void;
  onUpdateStamp: (id: string, patch: Partial<ImageStamp>) => void;
  onDeleteStamp: (id: string) => void;
  onAddHighlight: (box: HighlightBox) => void;
  onAddHighlights: (boxes: HighlightBox[]) => void;
  onUpdateHighlight: (id: string, patch: Partial<HighlightBox>) => void;
  onDeleteHighlight: (id: string) => void;
  onAddDrawing: (path: FreehandPath) => void;
  onDeleteDrawing: (id: string) => void;
  onZoomDelta: (delta: number) => void;
  onApplyCropCurrent: (crop: NormalizedRect) => void;
  onApplyCropAll: (crop: NormalizedRect) => void;
  onResetCrop: () => void;
  onPageDimensionsChange: (widthPt: number, heightPt: number) => void;
  onViewportWidthChange: (widthPx: number) => void;
  onBatchUpdatePage: (updater: (page: PageState) => PageState) => void;
}

interface DrawBoxState {
  kind: 'redact' | 'highlight' | 'select-group';
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  additive?: boolean;
}

interface GroupDragState {
  startClientX: number;
  startClientY: number;
  dxRatio: number;
  dyRatio: number;
}

type DragAction = 'move' | 'nw' | 'ne' | 'se' | 'sw';

interface DragOverlayState {
  kind: 'text' | 'redact' | 'edited-text' | 'stamp' | 'highlight';
  action: DragAction;
  id: string;
  startClientX: number;
  startClientY: number;
  originXRatio: number;
  originYRatio: number;
  originWRatio: number;
  originHRatio: number;
  currentXRatio: number;
  currentYRatio: number;
  currentWRatio: number;
  currentHRatio: number;
}

const MIN_REDACT_RATIO = 0.01;

interface EditTextDraft {
  pageId: string;
  detectedId: string;
  originalText: string;
  originalRect: NormalizedRect;
  xRatio: number;
  yRatio: number;
  newText: string;
  fontSizePt: number;
  color: string;
  bgColor: string;
  isBold: boolean;
  hasExistingEdit: boolean;
}

interface CachedTextLayerData {
  key: string;
  textContent: TextContent;
  viewport: PageViewport;
}

function mergeLineRects(
  rects: Array<{ left: number; top: number; right: number; bottom: number }>,
): Array<{ left: number; top: number; right: number; bottom: number }> {
  if (rects.length <= 1) {
    return rects;
  }

  const sorted = [...rects].sort((a, b) => {
    const aH = a.bottom - a.top;
    const bH = b.bottom - b.top;
    const tol = Math.max(4, Math.min(aH, bH) * 0.45);
    if (Math.abs(a.top - b.top) > tol) {
      return a.top - b.top;
    }
    return a.left - b.left;
  });

  const merged: Array<{ left: number; top: number; right: number; bottom: number }> =
    [];

  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (!last) {
      merged.push({ ...r });
      continue;
    }
    const lastH = last.bottom - last.top;
    const rH = r.bottom - r.top;
    const sameLine =
      Math.abs(last.top - r.top) <= Math.max(4, Math.min(lastH, rH) * 0.5) &&
      Math.abs(lastH - rH) <= Math.max(6, Math.min(lastH, rH) * 0.65);
    const smallGap = r.left - last.right <= Math.max(14, lastH * 1.2);

    if (sameLine && smallGap) {
      last.left = Math.min(last.left, r.left);
      last.top = Math.min(last.top, r.top);
      last.right = Math.max(last.right, r.right);
      last.bottom = Math.max(last.bottom, r.bottom);
    } else {
      merged.push({ ...r });
    }
  }

  return merged;
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

let measureCanvasCtx: CanvasRenderingContext2D | null = null;

function measureMaxLineWidthPx(
  text: string,
  fontSizePx: number,
  isBold: boolean,
): number {
  const lines = text.split('\n');
  if (typeof document !== 'undefined') {
    if (!measureCanvasCtx) {
      const scratch = document.createElement('canvas');
      measureCanvasCtx = scratch.getContext('2d');
    }
    if (measureCanvasCtx) {
      measureCanvasCtx.font = `${isBold ? '700 ' : '400 '}${fontSizePx}px Helvetica, Arial, sans-serif`;
      let maxW = 0;
      for (const line of lines) {
        maxW = Math.max(maxW, measureCanvasCtx.measureText(line).width);
      }
      return maxW;
    }
  }
  let maxChars = 0;
  for (const line of lines) {
    maxChars = Math.max(maxChars, line.length);
  }
  return maxChars * fontSizePx * 0.6;
}

export function EditorCanvas({
  pdfDoc,
  pageState,
  zoom,
  toolMode,
  onChangeToolMode,
  selectedOverlay,
  onSelectOverlay,
  onAddTextOverlay,
  onUpdateTextOverlay,
  onDeleteTextOverlay,
  onAddRedaction,
  onUpdateRedaction,
  onDeleteRedaction,
  onUpsertEditedText,
  onResetEditedText,
  onUpdateStamp,
  onDeleteStamp,
  onAddHighlight,
  onAddHighlights,
  onUpdateHighlight,
  onDeleteHighlight,
  onAddDrawing,
  onDeleteDrawing,
  onZoomDelta,
  onApplyCropCurrent,
  onApplyCropAll,
  onResetCrop,
  onPageDimensionsChange,
  onViewportWidthChange,
  onBatchUpdatePage,
}: EditorCanvasProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const inlineEditTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [isRendering, setIsRendering] = useState(false);
  const [canvasDims, setCanvasDims] = useState({ width: 612, height: 792 });
  const [pageBaseDims, setPageBaseDims] = useState({ widthPt: 612, heightPt: 792 });

  const [detectedTextItems, setDetectedTextItems] = useState<DetectedTextItem[]>([]);
  const [textLayerData, setTextLayerData] = useState<CachedTextLayerData | null>(null);
  const [extractedForKey, setExtractedForKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditTextDraft | null>(null);
  const [manualEditBoxWidthPx, setManualEditBoxWidthPx] = useState<number | null>(null);
  const [isSamplingBg, setIsSamplingBg] = useState(false);

  const [defaultTextSize, setDefaultTextSize] = useState(16);
  const [defaultTextColor, setDefaultTextColor] = useState('#111827');
  const [defaultRedactColor, setDefaultRedactColor] = useState<'#ffffff' | '#000000'>('#ffffff');
  const [defaultHighlightColor, setDefaultHighlightColor] = useState('#fde047');
  const [highlightSubMode, setHighlightSubMode] = useState<'text' | 'box'>('text');
  const [defaultPenColor, setDefaultPenColor] = useState('#2563eb');
  const [defaultPenWidthPt, setDefaultPenWidthPt] = useState(3);

  const [drawBox, setDrawBox] = useState<DrawBoxState | null>(null);
  const drawBoxRef = useRef<DrawBoxState | null>(null);
  const isDrawingBox = drawBox !== null;

  const [activeFreehand, setActiveFreehand] = useState<
    Array<{ xRatio: number; yRatio: number }> | null
  >(null);
  const activeFreehandRef = useRef<Array<{ xRatio: number; yRatio: number }> | null>(null);
  const isDrawingFreehand = activeFreehand !== null;

  const [dragOverlay, setDragOverlay] = useState<DragOverlayState | null>(null);
  const dragOverlayRef = useRef<DragOverlayState | null>(null);
  const isDraggingOverlay = dragOverlay !== null;

  const [groupSelectionState, setGroupSelectionState] = useState<{
    pageId: string;
    selection: GroupSelectionState;
  }>(() => ({
    pageId: pageState.id,
    selection: createEmptyGroupSelection(),
  }));

  const groupSelection =
    groupSelectionState.pageId === pageState.id
      ? groupSelectionState.selection
      : createEmptyGroupSelection();

  const setGroupSelection = useCallback(
    (
      updater:
        | GroupSelectionState
        | ((prev: GroupSelectionState) => GroupSelectionState),
    ): void => {
      setGroupSelectionState((curr) => {
        const base =
          curr.pageId === pageState.id
            ? curr.selection
            : createEmptyGroupSelection();
        const nextSelection =
          typeof updater === 'function' ? updater(base) : updater;
        return { pageId: pageState.id, selection: nextSelection };
      });
    },
    [pageState.id],
  );
  const [groupDrag, setGroupDrag] = useState<GroupDragState | null>(null);
  const groupDragRef = useRef<GroupDragState | null>(null);
  const isDraggingGroup = groupDrag !== null;
  const [touchGroupBoxMode, setTouchGroupBoxMode] = useState(false);

  const groupCount = countGroupSelection(groupSelection);

  const renderKey = `${pageState.sourceId}-${pageState.originalIndex}-${pageState.rotation}-${zoom}`;
  const hasExtractedCurrentRender = extractedForKey === renderKey;
  const activeEditDraft =
    toolMode === 'edit-text' &&
    editDraft !== null &&
    editDraft.pageId === pageState.id
      ? editDraft
      : null;

  const activeEditBoxWidthPx = (() => {
    if (!activeEditDraft) {
      return null;
    }
    const fontSizePx = activeEditDraft.fontSizePt * zoom;
    const minW = Math.min(
      canvasDims.width - 8,
      Math.max(
        activeEditDraft.originalRect.wRatio * canvasDims.width,
        canvasDims.width * 0.14,
        140,
      ),
    );
    const maxW = Math.max(
      minW,
      (1 - activeEditDraft.xRatio) * canvasDims.width - 8,
    );
    const measuredW =
      measureMaxLineWidthPx(
        activeEditDraft.newText,
        fontSizePx,
        activeEditDraft.isBold,
      ) + 28;
    return Math.min(maxW, Math.max(minW, measuredW, manualEditBoxWidthPx ?? 0));
  })();

  useLayoutEffect(() => {
    const el = inlineEditTextareaRef.current;
    if (!el || !activeEditDraft) {
      return;
    }
    const fontSizePx = activeEditDraft.fontSizePt * zoom;
    const maxH = Math.max(
      fontSizePx * 2,
      (1 - activeEditDraft.yRatio) * canvasDims.height - 6,
    );
    el.style.height = 'auto';
    const nextH = Math.min(
      maxH,
      Math.max(Math.ceil(fontSizePx * 1.25), el.scrollHeight),
    );
    el.style.height = `${nextH}px`;
  }, [
    activeEditDraft,
    activeEditBoxWidthPx,
    canvasDims.height,
    zoom,
  ]);

  // Measure scroll viewport width for "Fit Width"
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }

    const reportWidth = (): void => {
      onViewportWidthChange(el.clientWidth);
    };
    reportWidth();

    const observer = new ResizeObserver(() => {
      reportWidth();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [onViewportWidthChange]);

  // Ctrl/Cmd + Mouse Wheel zoom on workspace
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }

    const handleWheel = (event: WheelEvent): void => {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }
      event.preventDefault();
      const step = event.deltaY < 0 ? 0.15 : -0.15;
      onZoomDelta(step);
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [onZoomDelta]);

  // Render active PDF page onto high-DPI canvas and extract PDF text runs
  useEffect(() => {
    let isCancelled = false;

    const renderPage = async (): Promise<void> => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return;
      }

      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }

      setIsRendering(true);

      try {
        const pdfPage = await pdfDoc.getPage(pageState.originalIndex + 1);
        if (isCancelled) {
          return;
        }

        const totalRotation = (pdfPage.rotate + pageState.rotation) % 360;
        const baseViewport = pdfPage.getViewport({ scale: 1, rotation: totalRotation });
        const viewport = pdfPage.getViewport({ scale: zoom, rotation: totalRotation });

        setPageBaseDims({ widthPt: baseViewport.width, heightPt: baseViewport.height });
        onPageDimensionsChange(baseViewport.width, baseViewport.height);

        const maxDpr =
          typeof window !== 'undefined' && window.innerWidth < 768 ? 1.75 : 2.0;
        const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        const cssWidth = Math.max(1, Math.floor(viewport.width));
        const cssHeight = Math.max(1, Math.floor(viewport.height));

        canvas.width = Math.max(1, Math.floor(cssWidth * dpr));
        canvas.height = Math.max(1, Math.floor(cssHeight * dpr));
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        setCanvasDims({ width: cssWidth, height: cssHeight });

        const renderTask = pdfPage.render({
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTaskRef.current = renderTask;

        await renderTask.promise;
        if (isCancelled) {
          return;
        }

        const textContent = await pdfPage.getTextContent();
        if (isCancelled) {
          return;
        }

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const extracted = ctx
          ? await extractPageTextItems(pdfPage, viewport, ctx, textContent)
          : [];

        if (!isCancelled) {
          renderTaskRef.current = null;
          setDetectedTextItems(extracted);
          setTextLayerData({ key: renderKey, textContent, viewport });
          setExtractedForKey(renderKey);
          setIsRendering(false);
        }
      } catch (err: unknown) {
        if (
          err instanceof RenderingCancelledException ||
          (err instanceof Error && err.name === 'RenderingCancelledException')
        ) {
          return;
        }
        if (!isCancelled) {
          setIsRendering(false);
          console.error('Failed to render PDF page:', err);
        }
      }
    };

    void renderPage();

    return () => {
      isCancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [
    pdfDoc,
    pageState.sourceId,
    pageState.originalIndex,
    pageState.rotation,
    zoom,
    renderKey,
    onPageDimensionsChange,
  ]);

  // Render PDF.js TextLayer when Highlight "Select Text" mode is active
  const isTextHighlightActive =
    toolMode === 'highlight' && highlightSubMode === 'text';

  useEffect(() => {
    const container = textLayerRef.current;
    if (!container) {
      return;
    }

    container.replaceChildren();
    if (!isTextHighlightActive || !textLayerData || textLayerData.key !== renderKey) {
      return;
    }

    const textLayer = new TextLayer({
      textContentSource: textLayerData.textContent,
      container,
      viewport: textLayerData.viewport,
    });

    void textLayer.render().catch(() => {
      // Ignore canceled TextLayer render on rapid zoom/page change
    });

    return () => {
      textLayer.cancel();
      container.replaceChildren();
    };
  }, [isTextHighlightActive, textLayerData, renderKey]);

  // Handle dragging existing text or redaction overlays (commit once on pointerup)
  useEffect(() => {
    if (!isDraggingOverlay) {
      return;
    }

    const handlePointerMove = (event: globalThis.PointerEvent): void => {
      const stage = stageRef.current;
      const curr = dragOverlayRef.current;
      if (!stage || !curr) {
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const dx = (event.clientX - curr.startClientX) / rect.width;
      const dy = (event.clientY - curr.startClientY) / rect.height;

      let nextX = curr.originXRatio;
      let nextY = curr.originYRatio;
      let nextW = curr.originWRatio;
      let nextH = curr.originHRatio;

      if (curr.action === 'move') {
        if (curr.kind === 'text' || curr.kind === 'edited-text') {
          nextX = Math.min(0.96, Math.max(0, curr.originXRatio + dx));
          nextY = Math.min(0.96, Math.max(0, curr.originYRatio + dy));
        } else {
          nextX = Math.min(1 - curr.originWRatio, Math.max(0, curr.originXRatio + dx));
          nextY = Math.min(1 - curr.originHRatio, Math.max(0, curr.originYRatio + dy));
        }
      } else {
        let left = curr.originXRatio;
        let top = curr.originYRatio;
        let right = curr.originXRatio + curr.originWRatio;
        let bottom = curr.originYRatio + curr.originHRatio;

        if (curr.action.includes('w')) {
          left = Math.min(right - MIN_REDACT_RATIO, Math.max(0, curr.originXRatio + dx));
        }
        if (curr.action.includes('e')) {
          right = Math.max(
            left + MIN_REDACT_RATIO,
            Math.min(1, curr.originXRatio + curr.originWRatio + dx),
          );
        }
        if (curr.action.includes('n')) {
          top = Math.min(bottom - MIN_REDACT_RATIO, Math.max(0, curr.originYRatio + dy));
        }
        if (curr.action.includes('s')) {
          bottom = Math.max(
            top + MIN_REDACT_RATIO,
            Math.min(1, curr.originYRatio + curr.originHRatio + dy),
          );
        }

        nextX = left;
        nextY = top;
        nextW = right - left;
        nextH = bottom - top;
      }

      const nextState: DragOverlayState = {
        ...curr,
        currentXRatio: nextX,
        currentYRatio: nextY,
        currentWRatio: nextW,
        currentHRatio: nextH,
      };
      dragOverlayRef.current = nextState;
      setDragOverlay(nextState);
    };

    const handlePointerUp = (): void => {
      const curr = dragOverlayRef.current;
      dragOverlayRef.current = null;
      setDragOverlay(null);

      if (!curr) {
        return;
      }

      const moved =
        Math.abs(curr.currentXRatio - curr.originXRatio) > 0.0005 ||
        Math.abs(curr.currentYRatio - curr.originYRatio) > 0.0005 ||
        Math.abs(curr.currentWRatio - curr.originWRatio) > 0.0005 ||
        Math.abs(curr.currentHRatio - curr.originHRatio) > 0.0005;

      if (moved) {
        if (curr.kind === 'text') {
          onUpdateTextOverlay(curr.id, {
            xRatio: curr.currentXRatio,
            yRatio: curr.currentYRatio,
          });
        } else if (curr.kind === 'edited-text') {
          const existing = pageState.editedTexts.find((item) => item.id === curr.id);
          if (existing) {
            onUpsertEditedText({
              ...existing,
              xRatio: curr.currentXRatio,
              yRatio: curr.currentYRatio,
            });
          }
        } else if (curr.kind === 'stamp') {
          onUpdateStamp(curr.id, {
            rect: clampNormalizedRect({
              xRatio: curr.currentXRatio,
              yRatio: curr.currentYRatio,
              wRatio: curr.currentWRatio,
              hRatio: curr.currentHRatio,
            }),
          });
        } else if (curr.kind === 'highlight') {
          onUpdateHighlight(curr.id, {
            rect: clampNormalizedRect({
              xRatio: curr.currentXRatio,
              yRatio: curr.currentYRatio,
              wRatio: curr.currentWRatio,
              hRatio: curr.currentHRatio,
            }),
          });
        } else {
          onUpdateRedaction(curr.id, {
            rect: clampNormalizedRect({
              xRatio: curr.currentXRatio,
              yRatio: curr.currentYRatio,
              wRatio: curr.currentWRatio,
              hRatio: curr.currentHRatio,
            }),
          });
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [
    isDraggingOverlay,
    onUpdateHighlight,
    onUpdateTextOverlay,
    onUpdateRedaction,
    onUpdateStamp,
    onUpsertEditedText,
    pageState.editedTexts,
  ]);

  // Handle drawing new whiteout / redaction or highlight rectangle
  useEffect(() => {
    if (!isDrawingBox) {
      return;
    }

    const handlePointerMove = (event: globalThis.PointerEvent): void => {
      const stage = stageRef.current;
      const curr = drawBoxRef.current;
      if (!stage || !curr) {
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const nx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const ny = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const nextState: DrawBoxState = { ...curr, currentX: nx, currentY: ny };
      drawBoxRef.current = nextState;
      setDrawBox(nextState);
    };

    const handlePointerUp = (): void => {
      const curr = drawBoxRef.current;
      drawBoxRef.current = null;
      setDrawBox(null);

      if (!curr) {
        return;
      }

      const xRatio = Math.min(curr.startX, curr.currentX);
      const yRatio = Math.min(curr.startY, curr.currentY);
      const wRatio = Math.abs(curr.currentX - curr.startX);
      const hRatio = Math.abs(curr.currentY - curr.startY);

      if (wRatio >= 0.01 && hRatio >= 0.01) {
        if (curr.kind === 'select-group') {
          const marqueeRect = clampNormalizedRect({
            xRatio,
            yRatio,
            wRatio,
            hRatio,
          });
          const found = collectItemsInMarquee(
            marqueeRect,
            pageState,
            detectedTextItems,
            pageBaseDims.heightPt,
          );
          const nextSel = curr.additive
            ? mergeGroupSelections(groupSelection, found)
            : found;
          const totalFound = countGroupSelection(nextSel);

          if (totalFound === 0) {
            if (!curr.additive) {
              setGroupSelection(createEmptyGroupSelection());
              onSelectOverlay(null);
            }
          } else if (
            totalFound === 1 &&
            nextSel.detectedIds.size === 0
          ) {
            setGroupSelection(createEmptyGroupSelection());
            if (nextSel.editedTextIds.size === 1) {
              const id = Array.from(nextSel.editedTextIds)[0];
              onSelectOverlay({ kind: 'edited-text', id });
            } else if (nextSel.textIds.size === 1) {
              const id = Array.from(nextSel.textIds)[0];
              onSelectOverlay({ kind: 'text', id });
            } else if (nextSel.redactIds.size === 1) {
              const id = Array.from(nextSel.redactIds)[0];
              onSelectOverlay({ kind: 'redact', id });
            } else if (nextSel.highlightIds.size === 1) {
              const id = Array.from(nextSel.highlightIds)[0];
              onSelectOverlay({ kind: 'highlight', id });
            } else if (nextSel.stampIds.size === 1) {
              const id = Array.from(nextSel.stampIds)[0];
              onSelectOverlay({ kind: 'stamp', id });
            }
          } else {
            onSelectOverlay(null);
            setGroupSelection(nextSel);
          }
          return;
        }

        if (curr.kind === 'highlight') {
          const highlight: HighlightBox = {
            id: crypto.randomUUID(),
            rect: clampNormalizedRect({ xRatio, yRatio, wRatio, hRatio }),
            color: defaultHighlightColor,
            opacity: 0.35,
          };
          onAddHighlight(highlight);
          onSelectOverlay({ kind: 'highlight', id: highlight.id });
        } else {
          const box: RedactionBox = {
            id: crypto.randomUUID(),
            rect: clampNormalizedRect({ xRatio, yRatio, wRatio, hRatio }),
            color: defaultRedactColor,
          };
          onAddRedaction(box);
          onSelectOverlay({ kind: 'redact', id: box.id });
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [
    isDrawingBox,
    defaultHighlightColor,
    defaultRedactColor,
    detectedTextItems,
    groupSelection,
    onAddHighlight,
    onAddRedaction,
    onSelectOverlay,
    pageBaseDims.heightPt,
    pageState,
    setGroupSelection,
  ]);

  // Handle dragging an entire selected group smoothly (commit once on pointerup)
  useEffect(() => {
    if (!isDraggingGroup) {
      return;
    }

    const handlePointerMove = (event: globalThis.PointerEvent): void => {
      const stage = stageRef.current;
      const curr = groupDragRef.current;
      if (!stage || !curr) {
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const dxRatio = (event.clientX - curr.startClientX) / rect.width;
      const dyRatio = (event.clientY - curr.startClientY) / rect.height;
      const nextState: GroupDragState = { ...curr, dxRatio, dyRatio };
      groupDragRef.current = nextState;
      setGroupDrag(nextState);
    };

    const handlePointerUp = (): void => {
      const curr = groupDragRef.current;
      groupDragRef.current = null;
      setGroupDrag(null);
      if (!curr) {
        return;
      }

      if (Math.abs(curr.dxRatio) > 0.0008 || Math.abs(curr.dyRatio) > 0.0008) {
        let resultingSel: GroupSelectionState | null = null;
        onBatchUpdatePage((prevPage) => {
          const { nextPage, nextGroupSel } = applyDeltaToSelection(
            prevPage,
            groupSelection,
            detectedTextItems,
            curr.dxRatio,
            curr.dyRatio,
          );
          resultingSel = nextGroupSel;
          return nextPage;
        });
        if (resultingSel) {
          setGroupSelection(resultingSel);
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [
    detectedTextItems,
    groupSelection,
    isDraggingGroup,
    onBatchUpdatePage,
    setGroupSelection,
  ]);

  const nudgeSelectionBy = (deltaXPx: number, deltaYPx: number): void => {
    const dxRatio = deltaXPx / Math.max(1, canvasDims.width);
    const dyRatio = deltaYPx / Math.max(1, canvasDims.height);

    if (groupCount > 0) {
      let resultingSel: GroupSelectionState | null = null;
      onBatchUpdatePage((prevPage) => {
        const { nextPage, nextGroupSel } = applyDeltaToSelection(
          prevPage,
          groupSelection,
          detectedTextItems,
          dxRatio,
          dyRatio,
        );
        resultingSel = nextGroupSel;
        return nextPage;
      });
      if (resultingSel) {
        setGroupSelection(resultingSel);
      }
      return;
    }

    if (!selectedOverlay || selectedOverlay.kind === 'draw') {
      return;
    }

    const singleSel = createEmptyGroupSelection();
    if (selectedOverlay.kind === 'text') {
      singleSel.textIds.add(selectedOverlay.id);
    } else if (selectedOverlay.kind === 'edited-text') {
      singleSel.editedTextIds.add(selectedOverlay.id);
    } else if (selectedOverlay.kind === 'redact') {
      singleSel.redactIds.add(selectedOverlay.id);
    } else if (selectedOverlay.kind === 'highlight') {
      singleSel.highlightIds.add(selectedOverlay.id);
    } else if (selectedOverlay.kind === 'stamp') {
      singleSel.stampIds.add(selectedOverlay.id);
    }

    onBatchUpdatePage((prevPage) => {
      const { nextPage } = applyDeltaToSelection(
        prevPage,
        singleSel,
        detectedTextItems,
        dxRatio,
        dyRatio,
      );
      return nextPage;
    });
  };

  // Keyboard Arrow nudging & Group Delete / Escape
  useEffect(() => {
    const hasSelection = groupCount > 0 || (selectedOverlay !== null && selectedOverlay.kind !== 'draw');
    if (!hasSelection && !activeEditDraft) {
      return;
    }

    const handleCanvasKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (event.key === 'Escape') {
        if (activeEditDraft) {
          event.stopPropagation();
          setEditDraft(null);
          setIsSamplingBg(false);
          return;
        }
        if (groupCount > 0) {
          event.stopPropagation();
          setGroupSelection(createEmptyGroupSelection());
          return;
        }
      }

      if (isTyping) {
        return;
      }

      if ((event.key === 'Delete' || event.key === 'Backspace') && groupCount > 0) {
        event.preventDefault();
        event.stopPropagation();
        onBatchUpdatePage((prevPage) =>
          deleteGroupSelectionItems(prevPage, groupSelection, detectedTextItems),
        );
        setGroupSelection(createEmptyGroupSelection());
        return;
      }

      const stepPx = event.shiftKey ? 10 : 2;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        nudgeSelectionBy(-stepPx, 0);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        nudgeSelectionBy(stepPx, 0);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        nudgeSelectionBy(0, -stepPx);
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        nudgeSelectionBy(0, stepPx);
      }
    };

    window.addEventListener('keydown', handleCanvasKeyDown);
    return () => window.removeEventListener('keydown', handleCanvasKeyDown);
  });

  // Handle drawing new freehand ink path
  useEffect(() => {
    if (!isDrawingFreehand) {
      return;
    }

    const handlePointerMove = (event: globalThis.PointerEvent): void => {
      const stage = stageRef.current;
      const curr = activeFreehandRef.current;
      if (!stage || !curr) {
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const nx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const ny = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const last = curr[curr.length - 1];
      if (last && Math.hypot(nx - last.xRatio, ny - last.yRatio) < 0.0025) {
        return;
      }
      const nextPoints = [...curr, { xRatio: nx, yRatio: ny }];
      activeFreehandRef.current = nextPoints;
      setActiveFreehand(nextPoints);
    };

    const handlePointerUp = (): void => {
      const points = activeFreehandRef.current;
      activeFreehandRef.current = null;
      setActiveFreehand(null);

      if (points && points.length >= 2) {
        const drawing: FreehandPath = {
          id: crypto.randomUUID(),
          points,
          color: defaultPenColor,
          strokeWidthPt: defaultPenWidthPt,
        };
        onAddDrawing(drawing);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isDrawingFreehand, defaultPenColor, defaultPenWidthPt, onAddDrawing]);

  const sampleCanvasPixelHex = (clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) {
      return null;
    }

    const bounds = stage.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) {
      return null;
    }

    const normX = Math.min(1, Math.max(0, (clientX - bounds.left) / bounds.width));
    const normY = Math.min(1, Math.max(0, (clientY - bounds.top) / bounds.height));
    const px = Math.min(canvas.width - 1, Math.max(0, Math.round(normX * canvas.width)));
    const py = Math.min(canvas.height - 1, Math.max(0, Math.round(normY * canvas.height)));

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return null;
    }

    try {
      const pixel = ctx.getImageData(px, py, 1, 1).data;
      return `#${toHexByte(pixel[0])}${toHexByte(pixel[1])}${toHexByte(pixel[2])}`;
    } catch {
      return null;
    }
  };

  const openDetectedTextEditor = (item: DetectedTextItem): void => {
    const existing = pageState.editedTexts.find((e) => e.id === item.id);
    const defaultFontPt = Math.max(
      6,
      Math.min(144, Math.round(item.fontSizeRatio * pageBaseDims.heightPt)),
    );

    setIsSamplingBg(false);
    setManualEditBoxWidthPx(null);
    setEditDraft({
      pageId: pageState.id,
      detectedId: item.id,
      originalText: item.originalText,
      originalRect: existing?.originalRect ?? item.rect,
      xRatio: existing?.xRatio ?? item.rect.xRatio,
      yRatio: existing?.yRatio ?? item.rect.yRatio,
      newText: existing ? existing.newText : item.originalText,
      fontSizePt: existing
        ? Math.max(
            6,
            Math.min(144, Math.round(existing.fontSizeRatio * pageBaseDims.heightPt)),
          )
        : defaultFontPt,
      color: existing?.color ?? getContrastingTextHex(item.sampledBgHex),
      bgColor: existing?.bgColor ?? item.sampledBgHex,
      isBold: existing?.isBold ?? false,
      hasExistingEdit: Boolean(existing),
    });
  };

  const handleApplyEditDraft = (): void => {
    if (!activeEditDraft) {
      return;
    }

    const trimmed = activeEditDraft.newText;
    const isDeleted = trimmed.trim().length === 0;
    const fontSizeRatio = Math.max(
      0.005,
      Math.min(0.25, activeEditDraft.fontSizePt / Math.max(1, pageBaseDims.heightPt)),
    );

    onUpsertEditedText({
      id: activeEditDraft.detectedId,
      originalRect: activeEditDraft.originalRect,
      newText: trimmed,
      isDeleted,
      xRatio: activeEditDraft.xRatio,
      yRatio: activeEditDraft.yRatio,
      fontSizeRatio,
      color: activeEditDraft.color,
      bgColor: activeEditDraft.bgColor,
      isBold: activeEditDraft.isBold,
    });

    setEditDraft(null);
    setManualEditBoxWidthPx(null);
    setIsSamplingBg(false);
  };

  const handleDeleteOriginalText = (): void => {
    if (!activeEditDraft) {
      return;
    }

    const fontSizeRatio = Math.max(
      0.005,
      Math.min(0.25, activeEditDraft.fontSizePt / Math.max(1, pageBaseDims.heightPt)),
    );

    onUpsertEditedText({
      id: activeEditDraft.detectedId,
      originalRect: activeEditDraft.originalRect,
      newText: '',
      isDeleted: true,
      xRatio: activeEditDraft.xRatio,
      yRatio: activeEditDraft.yRatio,
      fontSizeRatio,
      color: activeEditDraft.color,
      bgColor: activeEditDraft.bgColor,
      isBold: activeEditDraft.isBold,
    });

    setEditDraft(null);
    setManualEditBoxWidthPx(null);
    setIsSamplingBg(false);
  };

  const handleResetDraftToOriginal = (): void => {
    if (!activeEditDraft) {
      return;
    }
    onResetEditedText(activeEditDraft.detectedId);
    setEditDraft(null);
    setManualEditBoxWidthPx(null);
    setIsSamplingBg(false);
  };

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || toolMode === 'crop') {
      return;
    }

    if (toolMode === 'edit-text' && isSamplingBg && activeEditDraft) {
      event.preventDefault();
      event.stopPropagation();
      const sampled = sampleCanvasPixelHex(event.clientX, event.clientY);
      if (sampled) {
        setEditDraft((prev) => (prev ? { ...prev, bgColor: sampled } : null));
      }
      setIsSamplingBg(false);
      return;
    }

    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const bounds = stage.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) {
      return;
    }

    const nx = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    const ny = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height));

    if (toolMode === 'view') {
      onSelectOverlay(null);
      if (!event.shiftKey) {
        setGroupSelection(createEmptyGroupSelection());
      }
      if (event.pointerType === 'mouse' || touchGroupBoxMode) {
        const initialBox: DrawBoxState = {
          kind: 'select-group',
          startX: nx,
          startY: ny,
          currentX: nx,
          currentY: ny,
          additive: event.shiftKey,
        };
        drawBoxRef.current = initialBox;
        setDrawBox(initialBox);
      }
      return;
    }

    if (toolMode === 'edit-text') {
      setEditDraft(null);
      setIsSamplingBg(false);
      return;
    }

    if (toolMode === 'text') {
      const overlay: TextOverlay = {
        id: crypto.randomUUID(),
        text: 'New Text',
        xRatio: Math.min(0.88, nx),
        yRatio: Math.min(0.92, ny),
        fontSize: defaultTextSize,
        color: defaultTextColor,
        isBold: false,
      };
      onAddTextOverlay(overlay);
      onSelectOverlay({ kind: 'text', id: overlay.id });
      return;
    }

    if (toolMode === 'highlight' && highlightSubMode === 'text') {
      onSelectOverlay(null);
      return;
    }

    if (toolMode === 'redact' || toolMode === 'highlight') {
      onSelectOverlay(null);
      const initialBox: DrawBoxState = {
        kind: toolMode === 'highlight' ? 'highlight' : 'redact',
        startX: nx,
        startY: ny,
        currentX: nx,
        currentY: ny,
      };
      drawBoxRef.current = initialBox;
      setDrawBox(initialBox);
      return;
    }

    if (toolMode === 'draw') {
      onSelectOverlay(null);
      const initialPoints = [{ xRatio: nx, yRatio: ny }];
      activeFreehandRef.current = initialPoints;
      setActiveFreehand(initialPoints);
    }
  };

  const handleTextLayerMouseUp = (event: MouseEvent<HTMLDivElement>): void => {
    if (!isTextHighlightActive) {
      return;
    }

    const stage = stageRef.current;
    if (!stage) {
      return;
    }
    const stageBounds = stage.getBoundingClientRect();
    if (stageBounds.width <= 0 || stageBounds.height <= 0) {
      return;
    }

    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const clientRects = Array.from(range.getClientRects()).filter(
        (r) =>
          r.width >= 2 &&
          r.height >= 4 &&
          r.right > stageBounds.left &&
          r.left < stageBounds.right &&
          r.bottom > stageBounds.top &&
          r.top < stageBounds.bottom,
      );

      const stageRelativeRects = clientRects.map((r) => ({
        left: Math.max(0, r.left - stageBounds.left),
        top: Math.max(0, r.top - stageBounds.top),
        right: Math.min(stageBounds.width, r.right - stageBounds.left),
        bottom: Math.min(stageBounds.height, r.bottom - stageBounds.top),
      }));

      const merged = mergeLineRects(stageRelativeRects);
      selection.removeAllRanges();

      const boxes: HighlightBox[] = merged
        .map((r) => ({
          id: crypto.randomUUID(),
          rect: clampNormalizedRect({
            xRatio: r.left / stageBounds.width,
            yRatio: r.top / stageBounds.height,
            wRatio: (r.right - r.left) / stageBounds.width,
            hRatio: (r.bottom - r.top) / stageBounds.height,
          }),
          color: defaultHighlightColor,
          opacity: 0.35,
        }))
        .filter((b) => b.rect.wRatio >= 0.004 && b.rect.hRatio >= 0.004);

      if (boxes.length > 0) {
        onAddHighlights(boxes);
        onSelectOverlay({ kind: 'highlight', id: boxes[boxes.length - 1].id });
      }
      return;
    }

    // Single click on a detected PDF text line highlights the whole line
    selection?.removeAllRanges();
    const nx = (event.clientX - stageBounds.left) / stageBounds.width;
    const ny = (event.clientY - stageBounds.top) / stageBounds.height;
    const hit = detectedTextItems.find(
      (item) =>
        nx >= item.rect.xRatio &&
        nx <= item.rect.xRatio + item.rect.wRatio &&
        ny >= item.rect.yRatio &&
        ny <= item.rect.yRatio + item.rect.hRatio,
    );

    if (hit) {
      const box: HighlightBox = {
        id: crypto.randomUUID(),
        rect: { ...hit.rect },
        color: defaultHighlightColor,
        opacity: 0.35,
      };
      onAddHighlights([box]);
      onSelectOverlay({ kind: 'highlight', id: box.id });
    }
  };

  const selectedText =
    selectedOverlay?.kind === 'text'
      ? pageState.texts.find((t) => t.id === selectedOverlay.id) ?? null
      : null;

  const selectedRedaction =
    selectedOverlay?.kind === 'redact'
      ? pageState.redactions.find((r) => r.id === selectedOverlay.id) ?? null
      : null;

  const selectedEditedText =
    selectedOverlay?.kind === 'edited-text'
      ? pageState.editedTexts.find((e) => e.id === selectedOverlay.id) ?? null
      : null;

  const selectedStamp =
    selectedOverlay?.kind === 'stamp'
      ? pageState.stamps.find((s) => s.id === selectedOverlay.id) ?? null
      : null;

  const selectedHighlight =
    selectedOverlay?.kind === 'highlight'
      ? pageState.highlights.find((h) => h.id === selectedOverlay.id) ?? null
      : null;

  const selectedDrawing =
    selectedOverlay?.kind === 'draw'
      ? pageState.drawings.find((d) => d.id === selectedOverlay.id) ?? null
      : null;

  const stageCursorClass =
    isSamplingBg ||
    toolMode === 'redact' ||
    toolMode === 'crop' ||
    (toolMode === 'highlight' && highlightSubMode === 'box') ||
    toolMode === 'draw' ||
    (toolMode === 'view' && touchGroupBoxMode)
      ? 'cursor-crosshair-tool touch-none'
      : dragOverlay !== null || isDraggingGroup
        ? 'touch-none cursor-grabbing'
        : toolMode === 'text' || isTextHighlightActive
          ? 'cursor-text-tool'
          : 'cursor-default';

  const startGroupDrag = (event: PointerEvent<HTMLElement>): void => {
    event.stopPropagation();
    const initial: GroupDragState = {
      startClientX: event.clientX,
      startClientY: event.clientY,
      dxRatio: 0,
      dyRatio: 0,
    };
    groupDragRef.current = initial;
    setGroupDrag(initial);
  };

  const toggleItemInGroup = (
    kind:
      | 'detected'
      | 'edited-text'
      | 'text'
      | 'redact'
      | 'highlight'
      | 'stamp',
    id: string,
  ): void => {
    onSelectOverlay(null);
    setGroupSelection((prev) => {
      const next = cloneGroupSelection(prev);
      const targetSet =
        kind === 'detected'
          ? next.detectedIds
          : kind === 'edited-text'
            ? next.editedTextIds
            : kind === 'text'
              ? next.textIds
              : kind === 'redact'
                ? next.redactIds
                : kind === 'highlight'
                  ? next.highlightIds
                  : next.stampIds;
      if (targetSet.has(id)) {
        targetSet.delete(id);
      } else {
        targetSet.add(id);
      }
      return next;
    });
  };

  const renderNudgeButtons = () => (
    <div
      role="group"
      aria-label="Move selection"
      className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950"
    >
      <button
        type="button"
        onClick={() => nudgeSelectionBy(-3, 0)}
        title="Move left (Left Arrow)"
        aria-label="Move left"
        className="rounded p-2 text-slate-600 hover:bg-white hover:text-slate-900 active:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800 md:p-1"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => nudgeSelectionBy(0, -3)}
        title="Move up (Up Arrow)"
        aria-label="Move up"
        className="rounded p-2 text-slate-600 hover:bg-white hover:text-slate-900 active:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800 md:p-1"
      >
        <ArrowUp className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => nudgeSelectionBy(0, 3)}
        title="Move down (Down Arrow)"
        aria-label="Move down"
        className="rounded p-2 text-slate-600 hover:bg-white hover:text-slate-900 active:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800 md:p-1"
      >
        <ArrowDown className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => nudgeSelectionBy(3, 0)}
        title="Move right (Right Arrow)"
        aria-label="Move right"
        className="rounded p-2 text-slate-600 hover:bg-white hover:text-slate-900 active:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800 md:p-1"
      >
        <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  const previewDrawRect: NormalizedRect | null = drawBox
    ? clampNormalizedRect({
        xRatio: Math.min(drawBox.startX, drawBox.currentX),
        yRatio: Math.min(drawBox.startY, drawBox.currentY),
        wRatio: Math.abs(drawBox.currentX - drawBox.startX),
        hRatio: Math.abs(drawBox.currentY - drawBox.startY),
      })
    : null;

  const editedTextMap = new Map(
    pageState.editedTexts.map((edited) => [edited.id, edited]),
  );

  const showScannedNotice =
    toolMode === 'edit-text' &&
    !isRendering &&
    hasExtractedCurrentRender &&
    detectedTextItems.length === 0;

  const hasSelectionToolbar =
    groupCount > 0 ||
    selectedText !== null ||
    selectedRedaction !== null ||
    selectedEditedText !== null ||
    selectedStamp !== null ||
    selectedHighlight !== null ||
    selectedDrawing !== null;

  const hasToolSpecificToolbar =
    (toolMode === 'edit-text' && (activeEditDraft !== null || showScannedNotice)) ||
    toolMode === 'text' ||
    toolMode === 'redact' ||
    toolMode === 'highlight' ||
    toolMode === 'draw';

  const isMobileOnlySelectBar =
    toolMode === 'view' && !hasSelectionToolbar && !activeEditDraft;

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      {/* Contextual Sub-Toolbar */}
      {(hasSelectionToolbar || hasToolSpecificToolbar || toolMode === 'view') && (
        <div
          className={[
            'flex flex-wrap items-center gap-2.5 border-b border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200 sm:px-4',
            isMobileOnlySelectBar ? 'md:hidden' : '',
          ].join(' ')}
        >
          {activeEditDraft ? (
            <>
              <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                <TextCursorInput className="h-3.5 w-3.5" />
                <span className="font-semibold">Edit Text</span>
              </div>

              <input
                type="text"
                value={activeEditDraft.newText}
                onChange={(e) =>
                  setEditDraft((prev) =>
                    prev ? { ...prev, newText: e.target.value } : null,
                  )
                }
                aria-label="Edit PDF text"
                placeholder="Type replacement text..."
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-base text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white md:hidden"
              />

              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() =>
                    setEditDraft((prev) =>
                      prev
                        ? { ...prev, fontSizePt: Math.max(6, prev.fontSizePt - 1) }
                        : null,
                    )
                  }
                  aria-label="Decrease font size"
                  className="rounded p-1 text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="min-w-[2.4rem] text-center font-medium tabular-nums">
                  {activeEditDraft.fontSizePt}pt
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setEditDraft((prev) =>
                      prev
                        ? { ...prev, fontSizePt: Math.min(144, prev.fontSizePt + 1) }
                        : null,
                    )
                  }
                  aria-label="Increase font size"
                  className="rounded p-1 text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>

              <label
                title="Text color"
                className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 dark:border-slate-700 dark:bg-slate-950"
              >
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Text
                </span>
                <input
                  type="color"
                  value={activeEditDraft.color}
                  onChange={(e) =>
                    setEditDraft((prev) =>
                      prev ? { ...prev, color: e.target.value } : null,
                    )
                  }
                  aria-label="Replacement text color"
                  className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                />
              </label>

              <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1 dark:border-slate-700 dark:bg-slate-950">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Patch
                </span>
                <input
                  type="color"
                  value={activeEditDraft.bgColor}
                  onChange={(e) =>
                    setEditDraft((prev) =>
                      prev ? { ...prev, bgColor: e.target.value } : null,
                    )
                  }
                  aria-label="Background cover patch color"
                  className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                />
                <button
                  type="button"
                  onClick={() => setIsSamplingBg((prev) => !prev)}
                  aria-pressed={isSamplingBg}
                  title="Sample background color from page"
                  className={[
                    'rounded p-1 transition',
                    isSamplingBg
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white',
                  ].join(' ')}
                >
                  <Pipette className="h-3 w-3" />
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  setEditDraft((prev) =>
                    prev ? { ...prev, isBold: !prev.isBold } : null,
                  )
                }
                aria-pressed={activeEditDraft.isBold}
                title="Toggle Bold"
                className={[
                  'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition',
                  activeEditDraft.isBold
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-500/20 dark:text-blue-200'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                ].join(' ')}
              >
                <Bold className="h-3 w-3" />
              </button>

              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDeleteOriginalText}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
                {activeEditDraft.hasExistingEdit && (
                  <button
                    type="button"
                    onClick={handleResetDraftToOriginal}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditDraft(null);
                    setIsSamplingBg(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <X className="h-3 w-3" />
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplyEditDraft}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-blue-700"
                >
                  <Check className="h-3 w-3" />
                  Apply
                </button>
              </div>
            </>
          ) : groupCount > 0 ? (
            <>
              <div className="flex items-center gap-1.5 font-semibold text-blue-600 dark:text-blue-400">
                <BoxSelect className="h-3.5 w-3.5" />
                <span>{groupCount} selected</span>
              </div>
              {renderNudgeButtons()}
              <span className="hidden text-slate-500 dark:text-slate-400 sm:inline">
                Drag or press Arrow keys to move group (Shift + Arrow for fast)
              </span>
              <div className="ml-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onBatchUpdatePage((prevPage) =>
                      deleteGroupSelectionItems(prevPage, groupSelection, detectedTextItems),
                    );
                    setGroupSelection(createEmptyGroupSelection());
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete ({groupCount})
                </button>
                <button
                  type="button"
                  onClick={() => setGroupSelection(createEmptyGroupSelection())}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                  Clear
                </button>
              </div>
            </>
          ) : selectedText ? (
            <>
              <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                <Type className="h-3.5 w-3.5" />
                <span className="font-medium">Edit Added Text</span>
              </div>
              <input
                type="text"
                value={selectedText.text}
                onChange={(e) =>
                  onUpdateTextOverlay(selectedText.id, { text: e.target.value })
                }
                aria-label="Overlay text content"
                placeholder="Enter text..."
                className="min-w-44 flex-1 max-w-xl rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-base text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-blue-400 sm:min-w-72 md:text-xs"
              />
              <label className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Size</span>
                <input
                  type="number"
                  min={6}
                  max={144}
                  value={selectedText.fontSize}
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(parsed)) {
                      onUpdateTextOverlay(selectedText.id, {
                        fontSize: Math.min(144, Math.max(6, parsed)),
                      });
                    }
                  }}
                  className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-blue-400"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Color</span>
                <input
                  type="color"
                  value={selectedText.color}
                  onChange={(e) =>
                    onUpdateTextOverlay(selectedText.id, { color: e.target.value })
                  }
                  aria-label="Text color"
                  className="h-7 w-8 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <button
                type="button"
                onClick={() =>
                  onUpdateTextOverlay(selectedText.id, { isBold: !selectedText.isBold })
                }
                aria-pressed={Boolean(selectedText.isBold)}
                title="Toggle Bold"
                className={[
                  'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 transition',
                  selectedText.isBold
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-500/20 dark:text-blue-200'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
                ].join(' ')}
              >
                <Bold className="h-3.5 w-3.5" />
                Bold
              </button>
              {renderNudgeButtons()}
              <button
                type="button"
                onClick={() => onDeleteTextOverlay(selectedText.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : selectedRedaction ? (
            <>
              <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                <Eraser className="h-3.5 w-3.5" />
                <span className="font-medium">Selected Redaction Box</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Fill:</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateRedaction(selectedRedaction.id, { color: '#ffffff' })
                  }
                  className={[
                    'rounded-md border px-2 py-1 text-xs',
                    selectedRedaction.color.toLowerCase() === '#ffffff'
                      ? 'border-blue-600 bg-white font-medium text-slate-900 ring-1 ring-blue-600/30 dark:border-blue-400'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                  ].join(' ')}
                >
                  Whiteout
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateRedaction(selectedRedaction.id, { color: '#000000' })
                  }
                  className={[
                    'rounded-md border px-2 py-1 text-xs',
                    selectedRedaction.color.toLowerCase() === '#000000'
                      ? 'border-blue-600 bg-black font-medium text-white ring-1 ring-blue-600/30 dark:border-blue-400'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                  ].join(' ')}
                >
                  Black Redact
                </button>
              </div>
              {renderNudgeButtons()}
              <button
                type="button"
                onClick={() => onDeleteRedaction(selectedRedaction.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : selectedEditedText ? (
            <>
              <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                <TextCursorInput className="h-3.5 w-3.5" />
                <span className="font-medium">Replacement Text Selected</span>
              </div>
              <span className="max-w-xs truncate text-slate-500 dark:text-slate-400">
                &ldquo;{selectedEditedText.newText}&rdquo;
              </span>
              <button
                type="button"
                onClick={() => {
                  const detected = detectedTextItems.find(
                    (d) => d.id === selectedEditedText.id,
                  );
                  onChangeToolMode('edit-text');
                  onSelectOverlay(null);
                  if (detected) {
                    openDetectedTextEditor(detected);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 font-medium text-blue-700 transition hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300"
              >
                Edit Content
              </button>
              {renderNudgeButtons()}
              <button
                type="button"
                onClick={() => {
                  onResetEditedText(selectedEditedText.id);
                  onSelectOverlay(null);
                }}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore Original
              </button>
            </>
          ) : selectedStamp ? (
            <>
              <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                <PenTool className="h-3.5 w-3.5" />
                <span className="font-medium">
                  {selectedStamp.kind === 'signature'
                    ? 'Selected Signature'
                    : 'Selected Image Stamp'}
                </span>
              </div>
              <span className="text-slate-500 dark:text-slate-400">
                Drag to move or use corner handles to resize
              </span>
              {renderNudgeButtons()}
              <button
                type="button"
                onClick={() => onDeleteStamp(selectedStamp.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : selectedHighlight ? (
            <>
              <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                <Highlighter className="h-3.5 w-3.5" />
                <span className="font-medium">Selected Highlight</span>
              </div>
              <div className="flex items-center gap-1.5">
                {[
                  { color: '#fde047', label: 'Yellow' },
                  { color: '#86efac', label: 'Green' },
                  { color: '#f9a8d4', label: 'Pink' },
                  { color: '#93c5fd', label: 'Blue' },
                ].map((opt) => (
                  <button
                    key={opt.color}
                    type="button"
                    onClick={() =>
                      onUpdateHighlight(selectedHighlight.id, { color: opt.color })
                    }
                    aria-label={`${opt.label} highlight`}
                    style={{ backgroundColor: opt.color }}
                    className={[
                      'h-5 w-5 rounded-full border-2 transition',
                      selectedHighlight.color === opt.color
                        ? 'scale-110 border-blue-600'
                        : 'border-slate-300 dark:border-slate-700',
                    ].join(' ')}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => onDeleteHighlight(selectedHighlight.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : selectedDrawing ? (
            <>
              <div className="flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                <Pencil className="h-3.5 w-3.5" />
                <span className="font-medium">Selected Ink Stroke</span>
              </div>
              <button
                type="button"
                onClick={() => onDeleteDrawing(selectedDrawing.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : toolMode === 'highlight' ? (
            <>
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => setHighlightSubMode('text')}
                  className={[
                    'rounded-md px-2 py-0.5 text-[11px] font-medium transition',
                    highlightSubMode === 'text'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white',
                  ].join(' ')}
                >
                  Select Text
                </button>
                <button
                  type="button"
                  onClick={() => setHighlightSubMode('box')}
                  className={[
                    'rounded-md px-2 py-0.5 text-[11px] font-medium transition',
                    highlightSubMode === 'box'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white',
                  ].join(' ')}
                >
                  Draw Box
                </button>
              </div>
              <span className="font-medium text-amber-700 dark:text-amber-300">
                {highlightSubMode === 'text'
                  ? 'Select words or click a line to highlight'
                  : 'Drag a box over any area to highlight'}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Color:</span>
                {[
                  { color: '#fde047', label: 'Yellow' },
                  { color: '#86efac', label: 'Green' },
                  { color: '#f9a8d4', label: 'Pink' },
                  { color: '#93c5fd', label: 'Blue' },
                ].map((opt) => (
                  <button
                    key={opt.color}
                    type="button"
                    onClick={() => setDefaultHighlightColor(opt.color)}
                    aria-label={`${opt.label} highlight`}
                    style={{ backgroundColor: opt.color }}
                    className={[
                      'h-5 w-5 rounded-full border-2 transition',
                      defaultHighlightColor === opt.color
                        ? 'scale-110 border-blue-600'
                        : 'border-slate-300 dark:border-slate-700',
                    ].join(' ')}
                  />
                ))}
              </div>
            </>
          ) : toolMode === 'draw' ? (
            <>
              <span className="font-medium text-blue-700 dark:text-blue-300">
                Click and drag on the page to draw freely
              </span>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Color</span>
                <input
                  type="color"
                  value={defaultPenColor}
                  onChange={(e) => setDefaultPenColor(e.target.value)}
                  className="h-7 w-8 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <div className="flex items-center gap-1">
                <span className="text-slate-500 dark:text-slate-400">Size:</span>
                {[2, 3, 5, 8].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setDefaultPenWidthPt(w)}
                    className={[
                      'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                      defaultPenWidthPt === w
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-500/20 dark:text-blue-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                    ].join(' ')}
                  >
                    {w}pt
                  </button>
                ))}
              </div>
            </>
          ) : toolMode === 'edit-text' ? (
            showScannedNotice ? (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                <Info className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Scanned or image-only page detected (no embedded text). Use{' '}
                  <strong>Whiteout + Add Text</strong> instead.
                </span>
                <button
                  type="button"
                  onClick={() => onChangeToolMode('redact')}
                  className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-amber-700"
                >
                  Switch to Whiteout
                </button>
              </div>
            ) : null
          ) : toolMode === 'text' ? (
            <>
              <span className="font-medium text-blue-700 dark:text-blue-300">
                Click anywhere on the page to place text
              </span>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Default Size</span>
                <input
                  type="number"
                  min={6}
                  max={144}
                  value={defaultTextSize}
                  onChange={(e) => {
                    const v = Number.parseInt(e.target.value, 10);
                    if (!Number.isNaN(v)) {
                      setDefaultTextSize(Math.min(144, Math.max(6, v)));
                    }
                  }}
                  className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white sm:text-xs"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Default Color</span>
                <input
                  type="color"
                  value={defaultTextColor}
                  onChange={(e) => setDefaultTextColor(e.target.value)}
                  className="h-7 w-8 cursor-pointer rounded border border-slate-300 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </>
          ) : (
            <>
              {toolMode === 'view' ? (
                <button
                  type="button"
                  onClick={() => setTouchGroupBoxMode((prev) => !prev)}
                  aria-pressed={touchGroupBoxMode}
                  className={[
                    'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition md:hidden',
                    touchGroupBoxMode
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
                  ].join(' ')}
                >
                  <BoxSelect className="h-3.5 w-3.5" />
                  {touchGroupBoxMode ? 'Box Select: ON' : 'Select Group Box'}
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDefaultRedactColor('#ffffff')}
                    className={[
                      'rounded-md border px-2.5 py-1 text-xs',
                      defaultRedactColor === '#ffffff'
                        ? 'border-blue-600 bg-white font-medium text-slate-900 ring-1 ring-blue-600/30 dark:border-blue-400'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                    ].join(' ')}
                  >
                    Whiteout
                  </button>
                  <button
                    type="button"
                    onClick={() => setDefaultRedactColor('#000000')}
                    className={[
                      'rounded-md border px-2.5 py-1 text-xs',
                      defaultRedactColor === '#000000'
                        ? 'border-blue-600 bg-black font-medium text-white ring-1 ring-blue-600/30 dark:border-blue-400'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                    ].join(' ')}
                  >
                    Black Redact
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Scrollable Page Workspace */}
      <div
        ref={scrollContainerRef}
        className="canvas-desk scrollbar-thin flex flex-1 items-start justify-center overflow-auto px-3 pt-3 pb-16 sm:p-6 lg:p-10"
      >
        <div
          ref={stageRef}
          onPointerDown={handleStagePointerDown}
          style={{
            width: `${canvasDims.width}px`,
            height: `${canvasDims.height}px`,
          }}
          className={`relative shrink-0 rounded-sm bg-white shadow-md ring-1 ring-slate-200 dark:shadow-2xl dark:ring-slate-800 ${stageCursorClass}`}
        >
          <canvas ref={canvasRef} className="block bg-white" />

          {isTextHighlightActive && (
            <div
              ref={textLayerRef}
              onMouseUp={handleTextLayerMouseUp}
              onPointerUp={handleTextLayerMouseUp}
              style={{ '--total-scale-factor': zoom } as CSSProperties}
              className="textLayer z-[15]"
            />
          )}

          {isRendering && (
            <div className="pointer-events-none absolute right-3 top-3 z-30 flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/90 px-2.5 py-1 text-[11px] text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900/85 dark:text-slate-200">
              <Loader2 className="h-3 w-3 animate-spin" />
              Rendering
            </div>
          )}

          {/* 1 & 2. Live Preview of Original Text Background Patches + Replacement Text */}
          {pageState.editedTexts.map((edited) => {
            const isActiveDraftTarget =
              activeEditDraft?.detectedId === edited.id;
            const isInGroup = groupSelection.editedTextIds.has(edited.id);
            const isSelected =
              isInGroup ||
              (selectedOverlay?.kind === 'edited-text' &&
                selectedOverlay.id === edited.id);
            const isDraggingThis =
              dragOverlay?.kind === 'edited-text' &&
              dragOverlay.id === edited.id;
            const groupDx = isInGroup && groupDrag ? groupDrag.dxRatio : 0;
            const groupDy = isInGroup && groupDrag ? groupDrag.dyRatio : 0;
            const textLeftRatio =
              (isDraggingThis ? dragOverlay.currentXRatio : edited.xRatio) + groupDx;
            const textTopRatio =
              (isDraggingThis ? dragOverlay.currentYRatio : edited.yRatio) + groupDy;

            return (
              <div key={`patch-${edited.id}`}>
                {/* Background Patch covering old PDF glyphs */}
                <div
                  style={{
                    left: `calc(${edited.originalRect.xRatio * 100}% - 2px)`,
                    top: `calc(${edited.originalRect.yRatio * 100}% - 2px)`,
                    width: `calc(${edited.originalRect.wRatio * 100}% + 4px)`,
                    height: `calc(${edited.originalRect.hRatio * 100}% + 4px)`,
                    backgroundColor: edited.bgColor,
                  }}
                  className={[
                    'pointer-events-none absolute z-[5]',
                    toolMode === 'edit-text'
                      ? isActiveDraftTarget
                        ? 'ring-2 ring-blue-600'
                        : 'ring-1 ring-emerald-500/50'
                      : '',
                  ].join(' ')}
                />

                {/* Replacement Text (draggable in Select/View mode, hidden while inline-editing) */}
                {!isActiveDraftTarget &&
                  !edited.isDeleted &&
                  edited.newText.trim().length > 0 && (
                    <div
                      onPointerDown={(e) => {
                        if (toolMode !== 'view') {
                          return;
                        }
                        if (e.shiftKey) {
                          e.stopPropagation();
                          toggleItemInGroup('edited-text', edited.id);
                          return;
                        }
                        if (isInGroup && groupCount > 1) {
                          startGroupDrag(e);
                          return;
                        }
                        e.stopPropagation();
                        setGroupSelection(createEmptyGroupSelection());
                        onSelectOverlay({ kind: 'edited-text', id: edited.id });
                        const initialDrag: DragOverlayState = {
                          kind: 'edited-text',
                          action: 'move',
                          id: edited.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          originXRatio: edited.xRatio,
                          originYRatio: edited.yRatio,
                          originWRatio: 0,
                          originHRatio: 0,
                          currentXRatio: edited.xRatio,
                          currentYRatio: edited.yRatio,
                          currentWRatio: 0,
                          currentHRatio: 0,
                        };
                        dragOverlayRef.current = initialDrag;
                        setDragOverlay(initialDrag);
                      }}
                      onDoubleClick={(e) => {
                        if (toolMode !== 'view') {
                          return;
                        }
                        e.stopPropagation();
                        const detected = detectedTextItems.find(
                          (d) => d.id === edited.id,
                        );
                        onChangeToolMode('edit-text');
                        onSelectOverlay(null);
                        setGroupSelection(createEmptyGroupSelection());
                        if (detected) {
                          openDetectedTextEditor(detected);
                        }
                      }}
                      style={{
                        left: `${textLeftRatio * 100}%`,
                        top: `${textTopRatio * 100}%`,
                        fontSize: `${edited.fontSizeRatio * canvasDims.height}px`,
                        lineHeight: 1.1,
                        color: edited.color,
                        fontWeight: edited.isBold ? 700 : 400,
                        fontFamily: 'Helvetica, Arial, sans-serif',
                      }}
                      className={[
                        'absolute z-[6] select-none whitespace-pre rounded px-0.5',
                        toolMode === 'view'
                          ? isSelected
                            ? 'cursor-move-item bg-blue-500/10 ring-2 ring-blue-600'
                            : 'cursor-move-item hover:ring-1 hover:ring-blue-500/70'
                          : 'pointer-events-none',
                      ].join(' ')}
                    >
                      {edited.newText}
                    </div>
                  )}
              </div>
            );
          })}

          {/* Interactive Hitboxes for Detected PDF Text Runs in 'edit-text' & 'view' Modes */}
          {(toolMode === 'edit-text' || toolMode === 'view') &&
            !isSamplingBg &&
            detectedTextItems.map((item) => {
              const isEdited = editedTextMap.has(item.id);
              const isDraftTarget = activeEditDraft?.detectedId === item.id;
              const isInGroup = groupSelection.detectedIds.has(item.id);

              if (toolMode === 'view' && isEdited) {
                return null;
              }

              const dragOffsetX = isInGroup && groupDrag ? groupDrag.dxRatio : 0;
              const dragOffsetY = isInGroup && groupDrag ? groupDrag.dyRatio : 0;

              return (
                <div key={item.id}>
                  {toolMode === 'view' && isInGroup && groupDrag && (
                    <>
                      <div
                        style={{
                          left: `calc(${item.rect.xRatio * 100}% - 2px)`,
                          top: `calc(${item.rect.yRatio * 100}% - 2px)`,
                          width: `calc(${item.rect.wRatio * 100}% + 4px)`,
                          height: `calc(${item.rect.hRatio * 100}% + 4px)`,
                          backgroundColor: item.sampledBgHex,
                        }}
                        className="pointer-events-none absolute z-[7]"
                      />
                      <div
                        style={{
                          left: `${(item.rect.xRatio + dragOffsetX) * 100}%`,
                          top: `${(item.rect.yRatio + dragOffsetY) * 100}%`,
                          fontSize: `${item.fontSizeRatio * canvasDims.height}px`,
                          lineHeight: 1.1,
                          fontFamily: 'Helvetica, Arial, sans-serif',
                          color: getContrastingTextHex(item.sampledBgHex),
                        }}
                        className="pointer-events-none absolute z-[9] whitespace-pre font-normal ring-1 ring-blue-600"
                      >
                        {item.originalText}
                      </div>
                    </>
                  )}

                  <button
                    type="button"
                    onPointerDown={(e) => {
                      if (toolMode === 'edit-text') {
                        e.stopPropagation();
                        return;
                      }
                      if (e.shiftKey) {
                        e.stopPropagation();
                        toggleItemInGroup('detected', item.id);
                        return;
                      }
                      if (isInGroup) {
                        startGroupDrag(e);
                        return;
                      }
                      e.stopPropagation();
                      onSelectOverlay(null);
                      const nextSel = createEmptyGroupSelection();
                      nextSel.detectedIds.add(item.id);
                      setGroupSelection(nextSel);
                      const initial: GroupDragState = {
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        dxRatio: 0,
                        dyRatio: 0,
                      };
                      groupDragRef.current = initial;
                      setGroupDrag(initial);
                    }}
                    onClick={(e) => {
                      if (toolMode === 'edit-text') {
                        e.stopPropagation();
                        openDetectedTextEditor(item);
                      }
                    }}
                    onDoubleClick={(e) => {
                      if (toolMode === 'view') {
                        e.stopPropagation();
                        setGroupSelection(createEmptyGroupSelection());
                        onChangeToolMode('edit-text');
                        openDetectedTextEditor(item);
                      }
                    }}
                    title={
                      toolMode === 'edit-text'
                        ? `Click to edit inline: "${item.originalText}"`
                        : 'Click/drag to move • Shift+Click for group • Double-click to edit'
                    }
                    aria-label={`PDF text: ${item.originalText}`}
                    style={{
                      left: `${item.rect.xRatio * 100}%`,
                      top: `${item.rect.yRatio * 100}%`,
                      width: `${item.rect.wRatio * 100}%`,
                      height: `${item.rect.hRatio * 100}%`,
                    }}
                    className={[
                      'absolute z-[8] rounded-[2px] transition-colors focus:outline-none',
                      toolMode === 'edit-text' ? 'cursor-text-tool' : 'cursor-move-item',
                      isDraftTarget
                        ? 'pointer-events-none'
                        : isInGroup
                          ? 'bg-blue-500/15 ring-2 ring-blue-600'
                          : isEdited
                            ? 'hover:bg-emerald-500/10 hover:outline-1 hover:outline-dashed hover:outline-emerald-600'
                            : 'hover:bg-blue-500/10 hover:outline-1 hover:outline-dashed hover:outline-blue-500',
                    ].join(' ')}
                  />
                </div>
              );
            })}

          {/* Passive Crop Mask Preview when Crop is applied & not actively editing Crop */}
          {pageState.crop && toolMode !== 'crop' && (
            <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
              <div
                className="absolute inset-x-0 top-0 bg-slate-900/40 dark:bg-slate-950/55"
                style={{ height: `${pageState.crop.yRatio * 100}%` }}
              />
              <div
                className="absolute inset-x-0 bottom-0 bg-slate-900/40 dark:bg-slate-950/55"
                style={{
                  height: `${(1 - pageState.crop.yRatio - pageState.crop.hRatio) * 100}%`,
                }}
              />
              <div
                className="absolute left-0 bg-slate-900/40 dark:bg-slate-950/55"
                style={{
                  top: `${pageState.crop.yRatio * 100}%`,
                  height: `${pageState.crop.hRatio * 100}%`,
                  width: `${pageState.crop.xRatio * 100}%`,
                }}
              />
              <div
                className="absolute right-0 bg-slate-900/40 dark:bg-slate-950/55"
                style={{
                  top: `${pageState.crop.yRatio * 100}%`,
                  height: `${pageState.crop.hRatio * 100}%`,
                  width: `${(1 - pageState.crop.xRatio - pageState.crop.wRatio) * 100}%`,
                }}
              />
              <div
                className="absolute border border-dashed border-blue-600/85 dark:border-blue-400/90"
                style={{
                  left: `${pageState.crop.xRatio * 100}%`,
                  top: `${pageState.crop.yRatio * 100}%`,
                  width: `${pageState.crop.wRatio * 100}%`,
                  height: `${pageState.crop.hRatio * 100}%`,
                }}
              />
            </div>
          )}

          {/* 3. User Redaction / Whiteout Rectangles */}
          {pageState.redactions.map((box) => {
            const isInGroup = groupSelection.redactIds.has(box.id);
            const isSelected =
              isInGroup ||
              (selectedOverlay?.kind === 'redact' && selectedOverlay.id === box.id);
            const isDraggingThis =
              dragOverlay?.kind === 'redact' && dragOverlay.id === box.id;
            const groupDx = isInGroup && groupDrag ? groupDrag.dxRatio : 0;
            const groupDy = isInGroup && groupDrag ? groupDrag.dyRatio : 0;
            const leftRatio =
              (isDraggingThis ? dragOverlay.currentXRatio : box.rect.xRatio) + groupDx;
            const topRatio =
              (isDraggingThis ? dragOverlay.currentYRatio : box.rect.yRatio) + groupDy;
            const widthRatio = isDraggingThis ? dragOverlay.currentWRatio : box.rect.wRatio;
            const heightRatio = isDraggingThis ? dragOverlay.currentHRatio : box.rect.hRatio;

            const startRedactDrag = (
              action: DragAction,
              e: PointerEvent<HTMLDivElement>,
            ): void => {
              if (toolMode === 'crop' || toolMode === 'edit-text') {
                return;
              }
              if (e.shiftKey && action === 'move') {
                e.stopPropagation();
                toggleItemInGroup('redact', box.id);
                return;
              }
              if (isInGroup && groupCount > 1 && action === 'move') {
                startGroupDrag(e);
                return;
              }
              e.stopPropagation();
              setGroupSelection(createEmptyGroupSelection());
              onSelectOverlay({ kind: 'redact', id: box.id });
              const initialDrag: DragOverlayState = {
                kind: 'redact',
                action,
                id: box.id,
                startClientX: e.clientX,
                startClientY: e.clientY,
                originXRatio: box.rect.xRatio,
                originYRatio: box.rect.yRatio,
                originWRatio: box.rect.wRatio,
                originHRatio: box.rect.hRatio,
                currentXRatio: box.rect.xRatio,
                currentYRatio: box.rect.yRatio,
                currentWRatio: box.rect.wRatio,
                currentHRatio: box.rect.hRatio,
              };
              dragOverlayRef.current = initialDrag;
              setDragOverlay(initialDrag);
            };

            const resizeHandles: Array<{
              action: Exclude<DragAction, 'move'>;
              className: string;
            }> = [
              { action: 'nw', className: '-top-2 -left-2 cursor-nwse-resize md:-top-1.5 md:-left-1.5' },
              { action: 'ne', className: '-top-2 -right-2 cursor-nesw-resize md:-top-1.5 md:-right-1.5' },
              { action: 'se', className: '-bottom-2 -right-2 cursor-nwse-resize md:-bottom-1.5 md:-right-1.5' },
              { action: 'sw', className: '-bottom-2 -left-2 cursor-nesw-resize md:-bottom-1.5 md:-left-1.5' },
            ];

            return (
              <div
                key={box.id}
                onPointerDown={(e) => startRedactDrag('move', e)}
                style={{
                  left: `${leftRatio * 100}%`,
                  top: `${topRatio * 100}%`,
                  width: `${widthRatio * 100}%`,
                  height: `${heightRatio * 100}%`,
                  backgroundColor: box.color,
                }}
                className={[
                  'cursor-move-item absolute z-10',
                  isSelected
                    ? 'ring-2 ring-blue-600 ring-offset-1'
                    : 'ring-1 ring-slate-400/50 hover:ring-blue-500',
                ].join(' ')}
              >
                {isSelected &&
                  toolMode !== 'crop' &&
                  toolMode !== 'edit-text' &&
                  resizeHandles.map((handle) => (
                    <div
                      key={handle.action}
                      onPointerDown={(e) => startRedactDrag(handle.action, e)}
                      className={`absolute h-4 w-4 rounded-sm border border-white bg-blue-600 shadow md:h-2.5 md:w-2.5 ${handle.className}`}
                    />
                  ))}
              </div>
            );
          })}

          {/* In-progress Box Draw Preview (Redact, Highlight, or Marquee Group Selection) */}
          {previewDrawRect && (
            <div
              style={{
                left: `${previewDrawRect.xRatio * 100}%`,
                top: `${previewDrawRect.yRatio * 100}%`,
                width: `${previewDrawRect.wRatio * 100}%`,
                height: `${previewDrawRect.hRatio * 100}%`,
                backgroundColor:
                  drawBox?.kind === 'select-group'
                    ? 'rgba(37, 99, 235, 0.12)'
                    : drawBox?.kind === 'highlight'
                      ? defaultHighlightColor
                      : defaultRedactColor,
                opacity:
                  drawBox?.kind === 'select-group'
                    ? 1
                    : drawBox?.kind === 'highlight'
                      ? 0.35
                      : 0.85,
              }}
              className={
                drawBox?.kind === 'select-group'
                  ? 'pointer-events-none absolute z-20 rounded-xs border border-dashed border-blue-600'
                  : 'pointer-events-none absolute z-20 ring-2 ring-blue-500'
              }
            />
          )}

          {/* 3.5. Translucent Highlight Boxes */}
          {pageState.highlights.map((hl) => {
            const isInGroup = groupSelection.highlightIds.has(hl.id);
            const isSelected =
              isInGroup ||
              (selectedOverlay?.kind === 'highlight' && selectedOverlay.id === hl.id);
            const isDraggingThis =
              dragOverlay?.kind === 'highlight' && dragOverlay.id === hl.id;
            const groupDx = isInGroup && groupDrag ? groupDrag.dxRatio : 0;
            const groupDy = isInGroup && groupDrag ? groupDrag.dyRatio : 0;
            const leftRatio =
              (isDraggingThis ? dragOverlay.currentXRatio : hl.rect.xRatio) + groupDx;
            const topRatio =
              (isDraggingThis ? dragOverlay.currentYRatio : hl.rect.yRatio) + groupDy;
            const widthRatio = isDraggingThis ? dragOverlay.currentWRatio : hl.rect.wRatio;
            const heightRatio = isDraggingThis ? dragOverlay.currentHRatio : hl.rect.hRatio;

            const startHighlightDrag = (
              action: DragAction,
              e: PointerEvent<HTMLDivElement>,
            ): void => {
              if (toolMode === 'crop' || toolMode === 'edit-text' || toolMode === 'draw') {
                return;
              }
              if (e.shiftKey && action === 'move') {
                e.stopPropagation();
                toggleItemInGroup('highlight', hl.id);
                return;
              }
              if (isInGroup && groupCount > 1 && action === 'move') {
                startGroupDrag(e);
                return;
              }
              e.stopPropagation();
              setGroupSelection(createEmptyGroupSelection());
              onSelectOverlay({ kind: 'highlight', id: hl.id });
              const initialDrag: DragOverlayState = {
                kind: 'highlight',
                action,
                id: hl.id,
                startClientX: e.clientX,
                startClientY: e.clientY,
                originXRatio: hl.rect.xRatio,
                originYRatio: hl.rect.yRatio,
                originWRatio: hl.rect.wRatio,
                originHRatio: hl.rect.hRatio,
                currentXRatio: hl.rect.xRatio,
                currentYRatio: hl.rect.yRatio,
                currentWRatio: hl.rect.wRatio,
                currentHRatio: hl.rect.hRatio,
              };
              dragOverlayRef.current = initialDrag;
              setDragOverlay(initialDrag);
            };

            const hlHandles: Array<{
              action: Exclude<DragAction, 'move'>;
              className: string;
            }> = [
              { action: 'nw', className: '-top-2 -left-2 cursor-nwse-resize md:-top-1.5 md:-left-1.5' },
              { action: 'ne', className: '-top-2 -right-2 cursor-nesw-resize md:-top-1.5 md:-right-1.5' },
              { action: 'se', className: '-bottom-2 -right-2 cursor-nwse-resize md:-bottom-1.5 md:-right-1.5' },
              { action: 'sw', className: '-bottom-2 -left-2 cursor-nesw-resize md:-bottom-1.5 md:-left-1.5' },
            ];

            return (
              <div
                key={hl.id}
                onPointerDown={(e) => startHighlightDrag('move', e)}
                style={{
                  left: `${leftRatio * 100}%`,
                  top: `${topRatio * 100}%`,
                  width: `${widthRatio * 100}%`,
                  height: `${heightRatio * 100}%`,
                  backgroundColor: hl.color,
                  opacity: hl.opacity,
                }}
                className={[
                  'cursor-move-item absolute z-[9]',
                  isSelected
                    ? 'ring-2 ring-blue-600'
                    : 'hover:ring-1 hover:ring-blue-500/60',
                ].join(' ')}
              >
                {isSelected &&
                  toolMode !== 'crop' &&
                  toolMode !== 'edit-text' &&
                  hlHandles.map((handle) => (
                    <div
                      key={handle.action}
                      onPointerDown={(e) => startHighlightDrag(handle.action, e)}
                      className={`absolute h-4 w-4 rounded-sm border border-white bg-blue-600 shadow md:h-2.5 md:w-2.5 ${handle.className}`}
                    />
                  ))}
              </div>
            );
          })}

          {/* 4.25. Freehand Ink Drawings SVG Layer */}
          {(pageState.drawings.length > 0 || activeFreehand !== null) && (
            <svg
              width={canvasDims.width}
              height={canvasDims.height}
              viewBox={`0 0 ${canvasDims.width} ${canvasDims.height}`}
              className="pointer-events-none absolute inset-0 z-[11]"
            >
              {pageState.drawings.map((drawing) => {
                const isSelected =
                  selectedOverlay?.kind === 'draw' &&
                  selectedOverlay.id === drawing.id;
                const dPoints = drawing.points
                  .map(
                    (pt) =>
                      `${(pt.xRatio * canvasDims.width).toFixed(1)},${(pt.yRatio * canvasDims.height).toFixed(1)}`,
                  )
                  .join(' ');

                return (
                  <polyline
                    key={drawing.id}
                    points={dPoints}
                    fill="none"
                    stroke={drawing.color}
                    strokeWidth={drawing.strokeWidthPt * zoom}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{
                      pointerEvents:
                        toolMode === 'view' ? 'stroke' : 'none',
                      cursor: toolMode === 'view' ? 'pointer' : 'inherit',
                      filter: isSelected
                        ? 'drop-shadow(0 0 3px rgba(37, 99, 235, 0.9))'
                        : undefined,
                    }}
                    onPointerDown={(e) => {
                      if (toolMode !== 'view') {
                        return;
                      }
                      e.stopPropagation();
                      onSelectOverlay({ kind: 'draw', id: drawing.id });
                    }}
                  />
                );
              })}

              {activeFreehand && activeFreehand.length >= 2 && (
                <polyline
                  points={activeFreehand
                    .map(
                      (pt) =>
                        `${(pt.xRatio * canvasDims.width).toFixed(1)},${(pt.yRatio * canvasDims.height).toFixed(1)}`,
                    )
                    .join(' ')}
                  fill="none"
                  stroke={defaultPenColor}
                  strokeWidth={defaultPenWidthPt * zoom}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>
          )}

          {/* 4. New Added Text Overlays */}
          {pageState.texts.map((overlay) => {
            const isInGroup = groupSelection.textIds.has(overlay.id);
            const isSelected =
              isInGroup ||
              (selectedOverlay?.kind === 'text' && selectedOverlay.id === overlay.id);
            const isDraggingThis =
              dragOverlay?.kind === 'text' && dragOverlay.id === overlay.id;
            const groupDx = isInGroup && groupDrag ? groupDrag.dxRatio : 0;
            const groupDy = isInGroup && groupDrag ? groupDrag.dyRatio : 0;
            const leftRatio =
              (isDraggingThis ? dragOverlay.currentXRatio : overlay.xRatio) + groupDx;
            const topRatio =
              (isDraggingThis ? dragOverlay.currentYRatio : overlay.yRatio) + groupDy;

            return (
              <div
                key={overlay.id}
                onPointerDown={(e) => {
                  if (toolMode === 'crop' || toolMode === 'edit-text') {
                    return;
                  }
                  if (e.shiftKey) {
                    e.stopPropagation();
                    toggleItemInGroup('text', overlay.id);
                    return;
                  }
                  if (isInGroup && groupCount > 1) {
                    startGroupDrag(e);
                    return;
                  }
                  e.stopPropagation();
                  setGroupSelection(createEmptyGroupSelection());
                  onSelectOverlay({ kind: 'text', id: overlay.id });
                  const initialDrag: DragOverlayState = {
                    kind: 'text',
                    action: 'move',
                    id: overlay.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    originXRatio: overlay.xRatio,
                    originYRatio: overlay.yRatio,
                    originWRatio: 0,
                    originHRatio: 0,
                    currentXRatio: overlay.xRatio,
                    currentYRatio: overlay.yRatio,
                    currentWRatio: 0,
                    currentHRatio: 0,
                  };
                  dragOverlayRef.current = initialDrag;
                  setDragOverlay(initialDrag);
                }}
                style={{
                  left: `${leftRatio * 100}%`,
                  top: `${topRatio * 100}%`,
                  fontSize: `${overlay.fontSize * zoom}px`,
                  lineHeight: 1.15,
                  color: overlay.color,
                  fontWeight: overlay.isBold ? 700 : 400,
                  fontFamily: 'Helvetica, Arial, sans-serif',
                }}
                className={[
                  'cursor-move-item absolute z-10 select-none whitespace-pre rounded px-0.5',
                  isSelected
                    ? 'bg-blue-500/10 ring-2 ring-blue-600'
                    : 'hover:ring-1 hover:ring-blue-500/70',
                ].join(' ')}
              >
                {overlay.text || ' '}
              </div>
            );
          })}

          {/* 4.5. Signature & Image Stamps */}
          {pageState.stamps.map((stamp) => {
            const isInGroup = groupSelection.stampIds.has(stamp.id);
            const isSelected =
              isInGroup ||
              (selectedOverlay?.kind === 'stamp' && selectedOverlay.id === stamp.id);
            const isDraggingThis =
              dragOverlay?.kind === 'stamp' && dragOverlay.id === stamp.id;
            const groupDx = isInGroup && groupDrag ? groupDrag.dxRatio : 0;
            const groupDy = isInGroup && groupDrag ? groupDrag.dyRatio : 0;
            const leftRatio =
              (isDraggingThis ? dragOverlay.currentXRatio : stamp.rect.xRatio) + groupDx;
            const topRatio =
              (isDraggingThis ? dragOverlay.currentYRatio : stamp.rect.yRatio) + groupDy;
            const widthRatio = isDraggingThis ? dragOverlay.currentWRatio : stamp.rect.wRatio;
            const heightRatio = isDraggingThis ? dragOverlay.currentHRatio : stamp.rect.hRatio;

            const startStampDrag = (
              action: DragAction,
              e: PointerEvent<HTMLDivElement>,
            ): void => {
              if (toolMode === 'crop' || toolMode === 'edit-text') {
                return;
              }
              if (e.shiftKey && action === 'move') {
                e.stopPropagation();
                toggleItemInGroup('stamp', stamp.id);
                return;
              }
              if (isInGroup && groupCount > 1 && action === 'move') {
                startGroupDrag(e);
                return;
              }
              e.stopPropagation();
              setGroupSelection(createEmptyGroupSelection());
              onSelectOverlay({ kind: 'stamp', id: stamp.id });
              const initialDrag: DragOverlayState = {
                kind: 'stamp',
                action,
                id: stamp.id,
                startClientX: e.clientX,
                startClientY: e.clientY,
                originXRatio: stamp.rect.xRatio,
                originYRatio: stamp.rect.yRatio,
                originWRatio: stamp.rect.wRatio,
                originHRatio: stamp.rect.hRatio,
                currentXRatio: stamp.rect.xRatio,
                currentYRatio: stamp.rect.yRatio,
                currentWRatio: stamp.rect.wRatio,
                currentHRatio: stamp.rect.hRatio,
              };
              dragOverlayRef.current = initialDrag;
              setDragOverlay(initialDrag);
            };

            const stampHandles: Array<{
              action: Exclude<DragAction, 'move'>;
              className: string;
            }> = [
              { action: 'nw', className: '-top-2 -left-2 cursor-nwse-resize md:-top-1.5 md:-left-1.5' },
              { action: 'ne', className: '-top-2 -right-2 cursor-nesw-resize md:-top-1.5 md:-right-1.5' },
              { action: 'se', className: '-bottom-2 -right-2 cursor-nwse-resize md:-bottom-1.5 md:-right-1.5' },
              { action: 'sw', className: '-bottom-2 -left-2 cursor-nesw-resize md:-bottom-1.5 md:-left-1.5' },
            ];

            return (
              <div
                key={stamp.id}
                onPointerDown={(e) => startStampDrag('move', e)}
                style={{
                  left: `${leftRatio * 100}%`,
                  top: `${topRatio * 100}%`,
                  width: `${widthRatio * 100}%`,
                  height: `${heightRatio * 100}%`,
                }}
                className={[
                  'cursor-move-item absolute z-[12] select-none',
                  isSelected
                    ? 'ring-2 ring-blue-600 ring-offset-1'
                    : 'hover:ring-1 hover:ring-blue-500/70',
                ].join(' ')}
              >
                <img
                  src={stamp.dataUrl}
                  alt={stamp.kind === 'signature' ? 'Signature' : 'Image stamp'}
                  className="pointer-events-none h-full w-full object-fill"
                  draggable={false}
                />
                {isSelected &&
                  toolMode !== 'crop' &&
                  toolMode !== 'edit-text' &&
                  stampHandles.map((handle) => (
                    <div
                      key={handle.action}
                      onPointerDown={(e) => startStampDrag(handle.action, e)}
                      className={`absolute h-4 w-4 rounded-sm border border-white bg-blue-600 shadow md:h-2.5 md:w-2.5 ${handle.className}`}
                    />
                  ))}
              </div>
            );
          })}

          {/* True On-PDF Inline Text Editor (covers old text & types directly on page without floating modal) */}
          {activeEditDraft && (
            <>
              <div
                style={{
                  left: `calc(${activeEditDraft.originalRect.xRatio * 100}% - 2px)`,
                  top: `calc(${activeEditDraft.originalRect.yRatio * 100}% - 2px)`,
                  width: `calc(${activeEditDraft.originalRect.wRatio * 100}% + 4px)`,
                  height: `calc(${activeEditDraft.originalRect.hRatio * 100}% + 4px)`,
                  backgroundColor: activeEditDraft.bgColor,
                }}
                className="pointer-events-none absolute z-[19]"
              />
              <textarea
                ref={inlineEditTextareaRef}
                autoFocus
                rows={1}
                value={activeEditDraft.newText}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => {
                  const measured = e.currentTarget.offsetWidth;
                  if (
                    activeEditBoxWidthPx !== null &&
                    Math.abs(measured - activeEditBoxWidthPx) > 4
                  ) {
                    setManualEditBoxWidthPx(measured);
                  }
                }}
                onChange={(e) =>
                  setEditDraft((prev) =>
                    prev ? { ...prev, newText: e.target.value } : null,
                  )
                }
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleApplyEditDraft();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditDraft(null);
                    setManualEditBoxWidthPx(null);
                    setIsSamplingBg(false);
                  }
                }}
                aria-label="Edit PDF text directly on page"
                style={{
                  left: `${activeEditDraft.xRatio * 100}%`,
                  top: `${activeEditDraft.yRatio * 100}%`,
                  width:
                    activeEditBoxWidthPx !== null
                      ? `${activeEditBoxWidthPx}px`
                      : undefined,
                  minWidth: `${Math.max(activeEditDraft.originalRect.wRatio * 100, 14)}%`,
                  maxWidth: `${Math.max(20, (1 - activeEditDraft.xRatio) * 100 - 1.5)}%`,
                  maxHeight: `${Math.max(20, (1 - activeEditDraft.yRatio) * 100 - 1)}%`,
                  fontSize: `${activeEditDraft.fontSizePt * zoom}px`,
                  lineHeight: 1.15,
                  color: activeEditDraft.color,
                  backgroundColor: activeEditDraft.bgColor,
                  fontWeight: activeEditDraft.isBold ? 700 : 400,
                  fontFamily: 'Helvetica, Arial, sans-serif',
                }}
                className="scrollbar-thin absolute z-30 resize overflow-y-auto rounded-[2px] px-0.5 py-0 outline-2 outline-blue-600 focus:outline-2 focus:outline-blue-600"
              />
            </>
          )}

          {/* Interactive 8-handle Crop Overlay */}
          {toolMode === 'crop' && (
            <CropOverlay
              key={`${pageState.id}-${JSON.stringify(pageState.crop)}`}
              initialCrop={pageState.crop}
              canvasWidthPx={canvasDims.width}
              canvasHeightPx={canvasDims.height}
              pageWidthPt={pageBaseDims.widthPt}
              pageHeightPt={pageBaseDims.heightPt}
              onApplyCurrent={onApplyCropCurrent}
              onApplyAll={onApplyCropAll}
              onResetCrop={onResetCrop}
            />
          )}
        </div>
      </div>
      {/* Floating Mobile Quick-Zoom Pill (easy one-thumb zoom) */}
      {toolMode !== 'crop' && (
        <div className="fixed bottom-20 right-3 z-20 flex items-center gap-0.5 rounded-full border border-slate-200/90 bg-white/95 p-1 shadow-lg backdrop-blur-sm dark:border-slate-700 dark:bg-slate-900/95 md:hidden">
          <button
            type="button"
            onClick={() => onZoomDelta(-0.2)}
            aria-label="Zoom out"
            className="rounded-full p-1.5 text-slate-700 active:bg-slate-100 dark:text-slate-200 dark:active:bg-slate-800"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[2.4rem] text-center text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-200">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => onZoomDelta(0.2)}
            aria-label="Zoom in"
            className="rounded-full p-1.5 text-slate-700 active:bg-slate-100 dark:text-slate-200 dark:active:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
