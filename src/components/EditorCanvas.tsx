import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import {
  RenderingCancelledException,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import {
  Bold,
  Check,
  Eraser,
  Info,
  Loader2,
  Minus,
  PenTool,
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
  ImageStamp,
  NormalizedRect,
  PageState,
  RedactionBox,
  SelectedOverlayRef,
  TextOverlay,
} from '../types/pdf';
import { extractPageTextItems } from '../utils/pdfTextExtractor';
import { clampNormalizedRect } from '../utils/pdfValidation';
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
  onApplyCropCurrent: (crop: NormalizedRect) => void;
  onApplyCropAll: (crop: NormalizedRect) => void;
  onResetCrop: () => void;
  onPageDimensionsChange: (widthPt: number, heightPt: number) => void;
  onViewportWidthChange: (widthPx: number) => void;
}

interface DrawRedactState {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

type DragAction = 'move' | 'nw' | 'ne' | 'se' | 'sw';

interface DragOverlayState {
  kind: 'text' | 'redact' | 'edited-text' | 'stamp';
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

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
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
  onApplyCropCurrent,
  onApplyCropAll,
  onResetCrop,
  onPageDimensionsChange,
  onViewportWidthChange,
}: EditorCanvasProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const [isRendering, setIsRendering] = useState(false);
  const [canvasDims, setCanvasDims] = useState({ width: 612, height: 792 });
  const [pageBaseDims, setPageBaseDims] = useState({ widthPt: 612, heightPt: 792 });

  const [detectedTextItems, setDetectedTextItems] = useState<DetectedTextItem[]>([]);
  const [extractedForKey, setExtractedForKey] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditTextDraft | null>(null);
  const [isSamplingBg, setIsSamplingBg] = useState(false);

  const [defaultTextSize, setDefaultTextSize] = useState(16);
  const [defaultTextColor, setDefaultTextColor] = useState('#111827');
  const [defaultRedactColor, setDefaultRedactColor] = useState<'#ffffff' | '#000000'>('#ffffff');

  const [drawRedact, setDrawRedact] = useState<DrawRedactState | null>(null);
  const drawRedactRef = useRef<DrawRedactState | null>(null);
  const isDrawingRedact = drawRedact !== null;

  const [dragOverlay, setDragOverlay] = useState<DragOverlayState | null>(null);
  const dragOverlayRef = useRef<DragOverlayState | null>(null);
  const isDraggingOverlay = dragOverlay !== null;

  const renderKey = `${pageState.originalIndex}-${pageState.rotation}-${zoom}`;
  const hasExtractedCurrentRender = extractedForKey === renderKey;
  const activeEditDraft =
    toolMode === 'edit-text' &&
    editDraft !== null &&
    editDraft.pageId === pageState.id
      ? editDraft
      : null;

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

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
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

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const extracted = ctx
          ? await extractPageTextItems(pdfPage, viewport, ctx)
          : [];

        if (!isCancelled) {
          renderTaskRef.current = null;
          setDetectedTextItems(extracted);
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
    pageState.originalIndex,
    pageState.rotation,
    zoom,
    renderKey,
    onPageDimensionsChange,
  ]);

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
    onUpdateTextOverlay,
    onUpdateRedaction,
    onUpdateStamp,
    onUpsertEditedText,
    pageState.editedTexts,
  ]);

  // Handle drawing new whiteout / redaction rectangle
  useEffect(() => {
    if (!isDrawingRedact) {
      return;
    }

    const handlePointerMove = (event: globalThis.PointerEvent): void => {
      const stage = stageRef.current;
      const curr = drawRedactRef.current;
      if (!stage || !curr) {
        return;
      }
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const nx = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const ny = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      const nextState: DrawRedactState = { ...curr, currentX: nx, currentY: ny };
      drawRedactRef.current = nextState;
      setDrawRedact(nextState);
    };

    const handlePointerUp = (): void => {
      const curr = drawRedactRef.current;
      drawRedactRef.current = null;
      setDrawRedact(null);

      if (!curr) {
        return;
      }

      const xRatio = Math.min(curr.startX, curr.currentX);
      const yRatio = Math.min(curr.startY, curr.currentY);
      const wRatio = Math.abs(curr.currentX - curr.startX);
      const hRatio = Math.abs(curr.currentY - curr.startY);

      if (wRatio >= 0.01 && hRatio >= 0.01) {
        const box: RedactionBox = {
          id: crypto.randomUUID(),
          rect: clampNormalizedRect({ xRatio, yRatio, wRatio, hRatio }),
          color: defaultRedactColor,
        };
        onAddRedaction(box);
        onSelectOverlay({ kind: 'redact', id: box.id });
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [isDrawingRedact, defaultRedactColor, onAddRedaction, onSelectOverlay]);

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
      color: existing?.color ?? '#000000',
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
    setIsSamplingBg(false);
  };

  const handleResetDraftToOriginal = (): void => {
    if (!activeEditDraft) {
      return;
    }
    onResetEditedText(activeEditDraft.detectedId);
    setEditDraft(null);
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

    if (toolMode === 'redact') {
      onSelectOverlay(null);
      const initialRedact: DrawRedactState = {
        startX: nx,
        startY: ny,
        currentX: nx,
        currentY: ny,
      };
      drawRedactRef.current = initialRedact;
      setDrawRedact(initialRedact);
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

  const stageCursorClass =
    isSamplingBg || toolMode === 'redact' || toolMode === 'crop'
      ? 'cursor-crosshair-tool'
      : toolMode === 'text'
        ? 'cursor-text-tool'
        : 'cursor-default';

  const previewRedactRect: NormalizedRect | null = drawRedact
    ? clampNormalizedRect({
        xRatio: Math.min(drawRedact.startX, drawRedact.currentX),
        yRatio: Math.min(drawRedact.startY, drawRedact.currentY),
        wRatio: Math.abs(drawRedact.currentX - drawRedact.startX),
        hRatio: Math.abs(drawRedact.currentY - drawRedact.startY),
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

  // Popover placement relative to clicked text block
  const popoverTopPct = activeEditDraft
    ? activeEditDraft.originalRect.yRatio > 0.65
      ? Math.max(4, (activeEditDraft.originalRect.yRatio - 0.32) * 100)
      : Math.min(82, (activeEditDraft.originalRect.yRatio + activeEditDraft.originalRect.hRatio) * 100 + 1.5)
    : 0;
  const popoverLeftPct = activeEditDraft
    ? Math.min(58, Math.max(2, activeEditDraft.originalRect.xRatio * 100))
    : 0;

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      {/* Contextual Sub-Toolbar */}
      {(toolMode === 'edit-text' ||
        toolMode === 'text' ||
        toolMode === 'redact' ||
        selectedText !== null ||
        selectedRedaction !== null ||
        selectedEditedText !== null ||
        selectedStamp !== null) && (
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200">
          {selectedText ? (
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
                className="w-48 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-blue-400 sm:w-64"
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
                <input
                  type="text"
                  value={selectedText.color}
                  onChange={(e) =>
                    onUpdateTextOverlay(selectedText.id, { color: e.target.value })
                  }
                  aria-label="Text hex color"
                  className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-blue-400"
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
              <button
                type="button"
                onClick={() => onDeleteStamp(selectedStamp.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : toolMode === 'edit-text' ? (
            <>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 font-medium text-blue-700 ring-1 ring-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-500/30">
                  <TextCursorInput className="h-3.5 w-3.5" />
                  Click any existing text on the page to edit or remove it.
                </span>
                {hasExtractedCurrentRender && detectedTextItems.length > 0 && (
                  <span className="text-slate-500 dark:text-slate-400">
                    {detectedTextItems.length} text block
                    {detectedTextItems.length === 1 ? '' : 's'} detected
                    {pageState.editedTexts.length > 0
                      ? ` • ${pageState.editedTexts.length} edited`
                      : ''}
                  </span>
                )}
              </div>

              {showScannedNotice && (
                <div className="ml-auto flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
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
              )}
            </>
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
                  className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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
              <span className="font-medium text-amber-700 dark:text-amber-300">
                Drag across any area to whiteout or redact
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Mode:</span>
                <button
                  type="button"
                  onClick={() => setDefaultRedactColor('#ffffff')}
                  className={[
                    'rounded-md border px-2 py-1 text-xs',
                    defaultRedactColor === '#ffffff'
                      ? 'border-blue-600 bg-white font-medium text-slate-900 ring-1 ring-blue-600/30 dark:border-blue-400'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                  ].join(' ')}
                >
                  Whiteout (#FFFFFF)
                </button>
                <button
                  type="button"
                  onClick={() => setDefaultRedactColor('#000000')}
                  className={[
                    'rounded-md border px-2 py-1 text-xs',
                    defaultRedactColor === '#000000'
                      ? 'border-blue-600 bg-black font-medium text-white ring-1 ring-blue-600/30 dark:border-blue-400'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                  ].join(' ')}
                >
                  Black Redact (#000000)
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Scrollable Page Workspace */}
      <div
        ref={scrollContainerRef}
        className="canvas-desk scrollbar-thin flex flex-1 items-start justify-center overflow-auto p-6 sm:p-10"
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
            const isSelected =
              selectedOverlay?.kind === 'edited-text' &&
              selectedOverlay.id === edited.id;
            const isDraggingThis =
              dragOverlay?.kind === 'edited-text' &&
              dragOverlay.id === edited.id;
            const textLeftRatio = isDraggingThis
              ? dragOverlay.currentXRatio
              : edited.xRatio;
            const textTopRatio = isDraggingThis
              ? dragOverlay.currentYRatio
              : edited.yRatio;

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

                {/* Replacement Text (draggable in Select/View mode) */}
                {!edited.isDeleted && edited.newText.trim().length > 0 && (
                  <div
                    onPointerDown={(e) => {
                      if (toolMode !== 'view') {
                        return;
                      }
                      e.stopPropagation();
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

          {/* Interactive Hitboxes for Detected PDF Text Runs in 'edit-text' Mode */}
          {toolMode === 'edit-text' &&
            !isSamplingBg &&
            detectedTextItems.map((item) => {
              const isEdited = editedTextMap.has(item.id);
              const isDraftTarget = activeEditDraft?.detectedId === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    openDetectedTextEditor(item);
                  }}
                  title={`Click to edit: "${item.originalText}"`}
                  aria-label={`Edit PDF text: ${item.originalText}`}
                  style={{
                    left: `${item.rect.xRatio * 100}%`,
                    top: `${item.rect.yRatio * 100}%`,
                    width: `${item.rect.wRatio * 100}%`,
                    height: `${item.rect.hRatio * 100}%`,
                  }}
                  className={[
                    'cursor-text-tool absolute z-[8] rounded-[2px] transition-colors focus:outline-none',
                    isDraftTarget
                      ? 'bg-blue-500/15 outline-2 outline-blue-600'
                      : isEdited
                        ? 'hover:bg-emerald-500/10 hover:outline-1 hover:outline-dashed hover:outline-emerald-600'
                        : 'hover:bg-blue-500/10 hover:outline-1 hover:outline-dashed hover:outline-blue-500',
                  ].join(' ')}
                />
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
            const isSelected =
              selectedOverlay?.kind === 'redact' && selectedOverlay.id === box.id;
            const isDraggingThis =
              dragOverlay?.kind === 'redact' && dragOverlay.id === box.id;
            const leftRatio = isDraggingThis ? dragOverlay.currentXRatio : box.rect.xRatio;
            const topRatio = isDraggingThis ? dragOverlay.currentYRatio : box.rect.yRatio;
            const widthRatio = isDraggingThis ? dragOverlay.currentWRatio : box.rect.wRatio;
            const heightRatio = isDraggingThis ? dragOverlay.currentHRatio : box.rect.hRatio;

            const startRedactDrag = (
              action: DragAction,
              e: PointerEvent<HTMLDivElement>,
            ): void => {
              if (toolMode === 'crop' || toolMode === 'edit-text') {
                return;
              }
              e.stopPropagation();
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
              { action: 'nw', className: '-top-1.5 -left-1.5 cursor-nwse-resize' },
              { action: 'ne', className: '-top-1.5 -right-1.5 cursor-nesw-resize' },
              { action: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
              { action: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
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
                      className={`absolute h-2.5 w-2.5 rounded-sm border border-white bg-blue-600 shadow ${handle.className}`}
                    />
                  ))}
              </div>
            );
          })}

          {/* In-progress Redact Draw Preview */}
          {previewRedactRect && (
            <div
              style={{
                left: `${previewRedactRect.xRatio * 100}%`,
                top: `${previewRedactRect.yRatio * 100}%`,
                width: `${previewRedactRect.wRatio * 100}%`,
                height: `${previewRedactRect.hRatio * 100}%`,
                backgroundColor: defaultRedactColor,
              }}
              className="pointer-events-none absolute z-20 opacity-85 ring-2 ring-amber-400"
            />
          )}

          {/* 4. New Added Text Overlays */}
          {pageState.texts.map((overlay) => {
            const isSelected =
              selectedOverlay?.kind === 'text' && selectedOverlay.id === overlay.id;
            const isDraggingThis =
              dragOverlay?.kind === 'text' && dragOverlay.id === overlay.id;
            const leftRatio = isDraggingThis ? dragOverlay.currentXRatio : overlay.xRatio;
            const topRatio = isDraggingThis ? dragOverlay.currentYRatio : overlay.yRatio;

            return (
              <div
                key={overlay.id}
                onPointerDown={(e) => {
                  if (toolMode === 'crop' || toolMode === 'edit-text') {
                    return;
                  }
                  e.stopPropagation();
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
            const isSelected =
              selectedOverlay?.kind === 'stamp' && selectedOverlay.id === stamp.id;
            const isDraggingThis =
              dragOverlay?.kind === 'stamp' && dragOverlay.id === stamp.id;
            const leftRatio = isDraggingThis ? dragOverlay.currentXRatio : stamp.rect.xRatio;
            const topRatio = isDraggingThis ? dragOverlay.currentYRatio : stamp.rect.yRatio;
            const widthRatio = isDraggingThis ? dragOverlay.currentWRatio : stamp.rect.wRatio;
            const heightRatio = isDraggingThis ? dragOverlay.currentHRatio : stamp.rect.hRatio;

            const startStampDrag = (
              action: DragAction,
              e: PointerEvent<HTMLDivElement>,
            ): void => {
              if (toolMode === 'crop' || toolMode === 'edit-text') {
                return;
              }
              e.stopPropagation();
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
              { action: 'nw', className: '-top-1.5 -left-1.5 cursor-nwse-resize' },
              { action: 'ne', className: '-top-1.5 -right-1.5 cursor-nesw-resize' },
              { action: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
              { action: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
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
                      className={`absolute h-2.5 w-2.5 rounded-sm border border-white bg-blue-600 shadow ${handle.className}`}
                    />
                  ))}
              </div>
            );
          })}

          {/* Floating Popover for Inline Existing PDF Text Editing */}
          {activeEditDraft && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                top: `${popoverTopPct}%`,
                left: `${popoverLeftPct}%`,
              }}
              className="absolute z-30 w-80 max-w-[92vw] rounded-2xl border border-slate-200 bg-white p-3.5 text-xs text-slate-800 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                  <TextCursorInput className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  <span>Edit PDF Text</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditDraft(null);
                    setIsSamplingBg(false);
                  }}
                  aria-label="Close text editor"
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              <textarea
                rows={2}
                value={activeEditDraft.newText}
                onChange={(e) =>
                  setEditDraft((prev) =>
                    prev ? { ...prev, newText: e.target.value } : null,
                  )
                }
                aria-label="Replacement text"
                placeholder="Enter replacement text (or leave empty to delete)..."
                className="w-full resize-none rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-blue-400"
              />

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {/* Font Size - / + */}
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
                  <span className="min-w-[2.5rem] text-center font-medium tabular-nums">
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

                {/* Text Color */}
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

                {/* Background Patch Color + Eyedropper */}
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
                    title={
                      isSamplingBg
                        ? 'Click anywhere on the PDF page to sample background color'
                        : 'Sample background color from page'
                    }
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

                {/* Bold Toggle */}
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
              </div>

              {isSamplingBg && (
                <p className="mt-1.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                  Click any background pixel on the page to sample its color...
                </p>
              )}

              <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDeleteOriginalText}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete Text
                  </button>
                  {activeEditDraft.hasExistingEdit && (
                    <button
                      type="button"
                      onClick={handleResetDraftToOriginal}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleApplyEditDraft}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-blue-700"
                >
                  <Check className="h-3 w-3" />
                  Apply
                </button>
              </div>
            </div>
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
    </div>
  );
}
