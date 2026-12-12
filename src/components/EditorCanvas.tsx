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
import { Bold, Eraser, Loader2, Trash2, Type } from 'lucide-react';
import type {
  EditorToolMode,
  NormalizedRect,
  PageState,
  RedactionBox,
  SelectedOverlayRef,
  TextOverlay,
} from '../types/pdf';
import { clampNormalizedRect } from '../utils/pdfValidation';
import { CropOverlay } from './CropOverlay';

interface EditorCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageState: PageState;
  zoom: number;
  toolMode: EditorToolMode;
  selectedOverlay: SelectedOverlayRef;
  onSelectOverlay: (ref: SelectedOverlayRef) => void;
  onAddTextOverlay: (overlay: TextOverlay) => void;
  onUpdateTextOverlay: (id: string, patch: Partial<TextOverlay>) => void;
  onDeleteTextOverlay: (id: string) => void;
  onAddRedaction: (box: RedactionBox) => void;
  onUpdateRedaction: (id: string, patch: Partial<RedactionBox>) => void;
  onDeleteRedaction: (id: string) => void;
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

interface DragOverlayState {
  kind: 'text' | 'redact';
  id: string;
  startClientX: number;
  startClientY: number;
  originXRatio: number;
  originYRatio: number;
  currentXRatio: number;
  currentYRatio: number;
  wRatio: number;
  hRatio: number;
}

export function EditorCanvas({
  pdfDoc,
  pageState,
  zoom,
  toolMode,
  selectedOverlay,
  onSelectOverlay,
  onAddTextOverlay,
  onUpdateTextOverlay,
  onDeleteTextOverlay,
  onAddRedaction,
  onUpdateRedaction,
  onDeleteRedaction,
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

  const [defaultTextSize, setDefaultTextSize] = useState(16);
  const [defaultTextColor, setDefaultTextColor] = useState('#111827');
  const [defaultRedactColor, setDefaultRedactColor] = useState<'#ffffff' | '#000000'>('#ffffff');

  const [drawRedact, setDrawRedact] = useState<DrawRedactState | null>(null);
  const drawRedactRef = useRef<DrawRedactState | null>(null);
  const isDrawingRedact = drawRedact !== null;

  const [dragOverlay, setDragOverlay] = useState<DragOverlayState | null>(null);
  const dragOverlayRef = useRef<DragOverlayState | null>(null);
  const isDraggingOverlay = dragOverlay !== null;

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

  // Render active PDF page onto high-DPI canvas, canceling stale tasks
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
        if (!isCancelled) {
          renderTaskRef.current = null;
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
  }, [pdfDoc, pageState.originalIndex, pageState.rotation, zoom, onPageDimensionsChange]);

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

      const nextX =
        curr.kind === 'text'
          ? Math.min(0.96, Math.max(0, curr.originXRatio + dx))
          : Math.min(1 - curr.wRatio, Math.max(0, curr.originXRatio + dx));
      const nextY =
        curr.kind === 'text'
          ? Math.min(0.96, Math.max(0, curr.originYRatio + dy))
          : Math.min(1 - curr.hRatio, Math.max(0, curr.originYRatio + dy));

      const nextState: DragOverlayState = {
        ...curr,
        currentXRatio: nextX,
        currentYRatio: nextY,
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
        Math.abs(curr.currentYRatio - curr.originYRatio) > 0.0005;

      if (moved) {
        if (curr.kind === 'text') {
          onUpdateTextOverlay(curr.id, {
            xRatio: curr.currentXRatio,
            yRatio: curr.currentYRatio,
          });
        } else {
          onUpdateRedaction(curr.id, {
            rect: {
              xRatio: curr.currentXRatio,
              yRatio: curr.currentYRatio,
              wRatio: curr.wRatio,
              hRatio: curr.hRatio,
            },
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
  }, [isDraggingOverlay, onUpdateTextOverlay, onUpdateRedaction]);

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

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || toolMode === 'crop') {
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

  const stageCursorClass =
    toolMode === 'text'
      ? 'cursor-text-tool'
      : toolMode === 'redact' || toolMode === 'crop'
        ? 'cursor-crosshair-tool'
        : 'cursor-default';

  const previewRedactRect: NormalizedRect | null = drawRedact
    ? clampNormalizedRect({
        xRatio: Math.min(drawRedact.startX, drawRedact.currentX),
        yRatio: Math.min(drawRedact.startY, drawRedact.currentY),
        wRatio: Math.abs(drawRedact.currentX - drawRedact.startX),
        hRatio: Math.abs(drawRedact.currentY - drawRedact.startY),
      })
    : null;

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      {/* Contextual Sub-Toolbar for Text / Whiteout / Selection */}
      {(toolMode === 'text' ||
        toolMode === 'redact' ||
        selectedText !== null ||
        selectedRedaction !== null) && (
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 bg-slate-900/80 px-4 py-2 text-xs text-slate-200">
          {selectedText ? (
            <>
              <div className="flex items-center gap-1.5 text-indigo-300">
                <Type className="h-3.5 w-3.5" />
                <span className="font-medium">Edit Text</span>
              </div>
              <input
                type="text"
                value={selectedText.text}
                onChange={(e) =>
                  onUpdateTextOverlay(selectedText.id, { text: e.target.value })
                }
                aria-label="Overlay text content"
                placeholder="Enter text..."
                className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white focus:border-indigo-400 focus:outline-none sm:w-64"
              />
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Size</span>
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
                  className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white focus:border-indigo-400 focus:outline-none"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Color</span>
                <input
                  type="color"
                  value={selectedText.color}
                  onChange={(e) =>
                    onUpdateTextOverlay(selectedText.id, { color: e.target.value })
                  }
                  aria-label="Text color"
                  className="h-7 w-8 cursor-pointer rounded border border-slate-700 bg-slate-950 p-0.5"
                />
                <input
                  type="text"
                  value={selectedText.color}
                  onChange={(e) =>
                    onUpdateTextOverlay(selectedText.id, { color: e.target.value })
                  }
                  aria-label="Text hex color"
                  className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-white focus:border-indigo-400 focus:outline-none"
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
                    ? 'border-indigo-500 bg-indigo-500/20 text-indigo-200'
                    : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700',
                ].join(' ')}
              >
                <Bold className="h-3.5 w-3.5" />
                Bold
              </button>
              <button
                type="button"
                onClick={() => onDeleteTextOverlay(selectedText.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-300 transition hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : selectedRedaction ? (
            <>
              <div className="flex items-center gap-1.5 text-amber-300">
                <Eraser className="h-3.5 w-3.5" />
                <span className="font-medium">Selected Redaction Box</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">Fill:</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateRedaction(selectedRedaction.id, { color: '#ffffff' })
                  }
                  className={[
                    'rounded-md border px-2 py-1 text-xs',
                    selectedRedaction.color.toLowerCase() === '#ffffff'
                      ? 'border-indigo-400 bg-white text-slate-900 font-medium'
                      : 'border-slate-700 bg-slate-800 text-slate-300',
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
                      ? 'border-indigo-400 bg-black text-white font-medium'
                      : 'border-slate-700 bg-slate-800 text-slate-300',
                  ].join(' ')}
                >
                  Black Redact
                </button>
              </div>
              <button
                type="button"
                onClick={() => onDeleteRedaction(selectedRedaction.id)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-300 transition hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            </>
          ) : toolMode === 'text' ? (
            <>
              <span className="text-indigo-300 font-medium">
                Click anywhere on the page to place text
              </span>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Default Size</span>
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
                  className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Default Color</span>
                <input
                  type="color"
                  value={defaultTextColor}
                  onChange={(e) => setDefaultTextColor(e.target.value)}
                  className="h-7 w-8 cursor-pointer rounded border border-slate-700 bg-slate-950 p-0.5"
                />
              </label>
            </>
          ) : (
            <>
              <span className="text-amber-300 font-medium">
                Drag across any area to whiteout or redact
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">Mode:</span>
                <button
                  type="button"
                  onClick={() => setDefaultRedactColor('#ffffff')}
                  className={[
                    'rounded-md border px-2 py-1 text-xs',
                    defaultRedactColor === '#ffffff'
                      ? 'border-indigo-400 bg-white text-slate-900 font-medium'
                      : 'border-slate-700 bg-slate-800 text-slate-300',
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
                      ? 'border-indigo-400 bg-black text-white font-medium'
                      : 'border-slate-700 bg-slate-800 text-slate-300',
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
        className="canvas-checkerboard scrollbar-thin flex flex-1 items-start justify-center overflow-auto p-6 sm:p-10"
      >
        <div
          ref={stageRef}
          onPointerDown={handleStagePointerDown}
          style={{
            width: `${canvasDims.width}px`,
            height: `${canvasDims.height}px`,
          }}
          className={`relative shrink-0 overflow-hidden rounded-sm bg-white shadow-2xl ring-1 ring-slate-700/80 ${stageCursorClass}`}
        >
          <canvas ref={canvasRef} className="block" />

          {isRendering && (
            <div className="pointer-events-none absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-200 shadow">
              <Loader2 className="h-3 w-3 animate-spin" />
              Rendering
            </div>
          )}

          {/* Passive Crop Mask Preview when Crop is applied & not actively editing Crop */}
          {pageState.crop && toolMode !== 'crop' && (
            <div className="pointer-events-none absolute inset-0 z-10">
              <div
                className="absolute inset-x-0 top-0 bg-slate-950/50"
                style={{ height: `${pageState.crop.yRatio * 100}%` }}
              />
              <div
                className="absolute inset-x-0 bottom-0 bg-slate-950/50"
                style={{
                  height: `${(1 - pageState.crop.yRatio - pageState.crop.hRatio) * 100}%`,
                }}
              />
              <div
                className="absolute left-0 bg-slate-950/50"
                style={{
                  top: `${pageState.crop.yRatio * 100}%`,
                  height: `${pageState.crop.hRatio * 100}%`,
                  width: `${pageState.crop.xRatio * 100}%`,
                }}
              />
              <div
                className="absolute right-0 bg-slate-950/50"
                style={{
                  top: `${pageState.crop.yRatio * 100}%`,
                  height: `${pageState.crop.hRatio * 100}%`,
                  width: `${(1 - pageState.crop.xRatio - pageState.crop.wRatio) * 100}%`,
                }}
              />
              <div
                className="absolute border border-dashed border-cyan-400/90"
                style={{
                  left: `${pageState.crop.xRatio * 100}%`,
                  top: `${pageState.crop.yRatio * 100}%`,
                  width: `${pageState.crop.wRatio * 100}%`,
                  height: `${pageState.crop.hRatio * 100}%`,
                }}
              />
            </div>
          )}

          {/* Redaction / Whiteout Rectangles */}
          {pageState.redactions.map((box) => {
            const isSelected =
              selectedOverlay?.kind === 'redact' && selectedOverlay.id === box.id;
            const isDraggingThis =
              dragOverlay?.kind === 'redact' && dragOverlay.id === box.id;
            const leftRatio = isDraggingThis ? dragOverlay.currentXRatio : box.rect.xRatio;
            const topRatio = isDraggingThis ? dragOverlay.currentYRatio : box.rect.yRatio;

            return (
              <div
                key={box.id}
                onPointerDown={(e) => {
                  if (toolMode === 'crop') {
                    return;
                  }
                  e.stopPropagation();
                  onSelectOverlay({ kind: 'redact', id: box.id });
                  const initialDrag: DragOverlayState = {
                    kind: 'redact',
                    id: box.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    originXRatio: box.rect.xRatio,
                    originYRatio: box.rect.yRatio,
                    currentXRatio: box.rect.xRatio,
                    currentYRatio: box.rect.yRatio,
                    wRatio: box.rect.wRatio,
                    hRatio: box.rect.hRatio,
                  };
                  dragOverlayRef.current = initialDrag;
                  setDragOverlay(initialDrag);
                }}
                style={{
                  left: `${leftRatio * 100}%`,
                  top: `${topRatio * 100}%`,
                  width: `${box.rect.wRatio * 100}%`,
                  height: `${box.rect.hRatio * 100}%`,
                  backgroundColor: box.color,
                }}
                className={[
                  'cursor-move-item absolute z-10',
                  isSelected
                    ? 'ring-2 ring-indigo-500 ring-offset-1'
                    : 'ring-1 ring-slate-400/50 hover:ring-indigo-400',
                ].join(' ')}
              />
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

          {/* Text Overlays */}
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
                  if (toolMode === 'crop') {
                    return;
                  }
                  e.stopPropagation();
                  onSelectOverlay({ kind: 'text', id: overlay.id });
                  const initialDrag: DragOverlayState = {
                    kind: 'text',
                    id: overlay.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    originXRatio: overlay.xRatio,
                    originYRatio: overlay.yRatio,
                    currentXRatio: overlay.xRatio,
                    currentYRatio: overlay.yRatio,
                    wRatio: 0,
                    hRatio: 0,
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
                    ? 'bg-indigo-500/10 ring-2 ring-indigo-500'
                    : 'hover:ring-1 hover:ring-indigo-400/70',
                ].join(' ')}
              >
                {overlay.text || ' '}
              </div>
            );
          })}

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
