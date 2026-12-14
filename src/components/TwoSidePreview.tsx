import { useEffect, useMemo, useRef, useState } from 'react';
import { RenderingCancelledException, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FilePlus2,
  FlipVertical2,
  Layers,
  Loader2,
  Pencil,
} from 'lucide-react';
import type { PageState } from '../types/pdf';
import type { BlankPageColor } from '../utils/blankPage';
import { applyCropToCanvas, drawPageOverlaysToCanvas } from '../utils/canvasOverlayRenderer';

type SpreadMode = 'duplex' | 'book';
type FlipEdge = 'long' | 'short';
type SheetScope = 'current' | 'all';

interface TwoSidePreviewProps {
  pages: PageState[];
  sourcePdfDocs: Record<string, PDFDocumentProxy>;
  activePageIndex: number;
  onSelectPageToEdit: (pageIndex: number) => void;
  onAddBlankPageAfter: (afterIndex: number, color: BlankPageColor) => void;
  isAddingBlankPage: boolean;
  onClosePreview: () => void;
}

interface PreviewSheetPair {
  sheetNumber: number;
  leftIndex: number | null;
  rightIndex: number | null;
}

interface PreviewPageCanvasProps {
  pdfDoc: PDFDocumentProxy | null;
  pageState: PageState;
  flipUpsideDown: boolean;
}

function PreviewPageCanvas({
  pdfDoc,
  pageState,
  flipUpsideDown,
}: PreviewPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const [isRendering, setIsRendering] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !pdfDoc) {
      setIsRendering(false);
      return;
    }

    let isCancelled = false;

    const renderPreview = async (): Promise<void> => {
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      setIsRendering(true);

      const scratchCanvas = document.createElement('canvas');

      try {
        const pdfPage = await pdfDoc.getPage(pageState.originalIndex + 1);
        if (isCancelled) {
          return;
        }

        const totalRotation = (pdfPage.rotate + pageState.rotation) % 360;
        const baseViewport = pdfPage.getViewport({ scale: 1, rotation: totalRotation });
        const targetMaxPx = 760;
        const scale = Math.min(
          1.4,
          targetMaxPx / Math.max(1, baseViewport.width, baseViewport.height),
        );
        const viewport = pdfPage.getViewport({ scale, rotation: totalRotation });

        scratchCanvas.width = Math.max(1, Math.round(viewport.width));
        scratchCanvas.height = Math.max(1, Math.round(viewport.height));

        const renderTask = pdfPage.render({ canvas: scratchCanvas, viewport });
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        if (isCancelled) {
          return;
        }

        const scratchCtx = scratchCanvas.getContext('2d');
        if (scratchCtx) {
          await drawPageOverlaysToCanvas(
            scratchCtx,
            pageState,
            baseViewport.height,
            scale,
          );
        }
        if (isCancelled) {
          return;
        }

        const cropped = applyCropToCanvas(
          scratchCanvas,
          pageState.crop,
          baseViewport.width,
          baseViewport.height,
        );

        try {
          const outWidth = cropped.canvas.width;
          const outHeight = cropped.canvas.height;
          canvas.width = outWidth;
          canvas.height = outHeight;

          const outCtx = canvas.getContext('2d');
          if (outCtx) {
            outCtx.drawImage(cropped.canvas, 0, 0);
          }
        } finally {
          if (cropped.cropCanvas) {
            cropped.cropCanvas.width = 0;
            cropped.cropCanvas.height = 0;
          }
        }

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
        }
      } finally {
        scratchCanvas.width = 0;
        scratchCanvas.height = 0;
      }
    };

    void renderPreview();

    return () => {
      isCancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, [pageState, pdfDoc]);

  return (
    <div className="relative flex w-full items-center justify-center">
      <canvas
        ref={canvasRef}
        style={
          flipUpsideDown ? { transform: 'rotate(180deg)' } : undefined
        }
        className="max-h-[58vh] w-auto max-w-full rounded-xs bg-white object-contain shadow-md ring-1 ring-slate-200 transition-transform duration-150 dark:ring-slate-700"
      />
      {isRendering && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded bg-white/60 dark:bg-slate-900/50">
          <Loader2 className="h-5 w-5 animate-spin text-blue-600 dark:text-blue-400" />
        </div>
      )}
    </div>
  );
}

export function TwoSidePreview({
  pages,
  sourcePdfDocs,
  activePageIndex,
  onSelectPageToEdit,
  onAddBlankPageAfter,
  isAddingBlankPage,
  onClosePreview,
}: TwoSidePreviewProps) {
  const [spreadMode, setSpreadMode] = useState<SpreadMode>('duplex');
  const [flipEdge, setFlipEdge] = useState<FlipEdge>('long');
  const [sheetScope, setSheetScope] = useState<SheetScope>('current');
  const [manualSheet, setManualSheet] = useState<{
    syncKey: string;
    index: number;
  } | null>(null);

  const sheets = useMemo<PreviewSheetPair[]>(() => {
    const result: PreviewSheetPair[] = [];
    if (pages.length === 0) {
      return result;
    }

    if (spreadMode === 'duplex') {
      for (let i = 0; i < pages.length; i += 2) {
        result.push({
          sheetNumber: Math.floor(i / 2) + 1,
          leftIndex: i,
          rightIndex: i + 1 < pages.length ? i + 1 : null,
        });
      }
      return result;
    }

    // Book spread: cover on right [null, 0], then facing pairs [1, 2], [3, 4], ...
    result.push({
      sheetNumber: 1,
      leftIndex: null,
      rightIndex: 0,
    });
    for (let i = 1; i < pages.length; i += 2) {
      result.push({
        sheetNumber: result.length + 1,
        leftIndex: i,
        rightIndex: i + 1 < pages.length ? i + 1 : null,
      });
    }
    return result;
  }, [pages.length, spreadMode]);

  const syncKey = `${spreadMode}:${activePageIndex}:${pages.length}`;
  const defaultSheetIndex = Math.max(
    0,
    sheets.findIndex(
      (s) => s.leftIndex === activePageIndex || s.rightIndex === activePageIndex,
    ),
  );
  const rawSheetIndex =
    manualSheet && manualSheet.syncKey === syncKey
      ? manualSheet.index
      : defaultSheetIndex;
  const safeSheetIndex = Math.min(Math.max(0, rawSheetIndex), Math.max(0, sheets.length - 1));
  const visibleSheets =
    sheetScope === 'all'
      ? sheets
      : sheets[safeSheetIndex]
        ? [sheets[safeSheetIndex]]
        : [];

  const renderSlot = (
    pageIndex: number | null,
    side: 'left' | 'right',
    sheet: PreviewSheetPair,
  ) => {
    const isBackDuplex = spreadMode === 'duplex' && side === 'right';
    const slotTitle =
      spreadMode === 'duplex'
        ? side === 'left'
          ? 'Front Side'
          : 'Back Side'
        : sheet.sheetNumber === 1 && side === 'left'
          ? 'Inside Cover (Blank)'
          : side === 'left'
            ? 'Left Page'
            : 'Right Page';

    if (pageIndex === null) {
      const insertAfterIndex =
        sheet.leftIndex !== null
          ? sheet.leftIndex
          : sheet.rightIndex !== null
            ? Math.max(0, sheet.rightIndex - 1)
            : pages.length - 1;
      const canInsertHere = spreadMode === 'duplex' || sheet.sheetNumber > 1;

      return (
        <div className="flex min-h-[190px] flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-3 text-center dark:border-slate-700 dark:bg-slate-900/50 sm:min-h-[280px] sm:p-5">
          <span className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {slotTitle}
          </span>
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {spreadMode === 'duplex' ? 'Empty Back Side' : 'No Facing Page'}
          </p>
          {canInsertHere && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                disabled={isAddingBlankPage}
                onClick={() => onAddBlankPageAfter(insertAfterIndex, 'white')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 shadow-2xs transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FilePlus2 className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                + Blank Page
              </button>
              <button
                type="button"
                disabled={isAddingBlankPage}
                onClick={() => onAddBlankPageAfter(insertAfterIndex, 'black')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white shadow-2xs transition hover:bg-black disabled:opacity-50 dark:border-slate-500"
              >
                + Black
              </button>
            </div>
          )}
        </div>
      );
    }

    const pageState = pages[pageIndex];
    const pdfDoc = pageState ? sourcePdfDocs[pageState.sourceId] ?? null : null;
    const isCurrentActive = pageIndex === activePageIndex;
    const flipUpsideDown = isBackDuplex && flipEdge === 'short';

    return (
      <div
        className={[
          'group flex flex-col rounded-xl border bg-white/80 p-2 transition dark:bg-slate-900/70 sm:p-3',
          isCurrentActive
            ? 'border-blue-500 ring-2 ring-blue-500/30'
            : 'border-slate-200 hover:border-blue-400 dark:border-slate-800 dark:hover:border-blue-500/60',
        ].join(' ')}
      >
        <div className="mb-2 flex items-center justify-between gap-1 text-[11px]">
          <span className="font-semibold text-slate-700 dark:text-slate-200">
            {slotTitle} • P{pageIndex + 1}
          </span>
          <button
            type="button"
            onClick={() => onSelectPageToEdit(pageIndex)}
            className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700 transition hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25"
          >
            <Pencil className="h-2.5 w-2.5" />
            Edit
          </button>
        </div>

        <button
          type="button"
          onClick={() => onSelectPageToEdit(pageIndex)}
          title={`Click to edit Page ${pageIndex + 1}`}
          className="flex flex-1 items-center justify-center rounded-lg bg-slate-100/80 p-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-slate-950/70 sm:p-3"
        >
          {pageState && (
            <PreviewPageCanvas
              pdfDoc={pdfDoc}
              pageState={pageState}
              flipUpsideDown={flipUpsideDown}
            />
          )}
        </button>

        {flipUpsideDown && (
          <p className="mt-1.5 text-center text-[10px] text-amber-700 dark:text-amber-300">
            Flipped 180° (Short-edge back preview)
          </p>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="2-Side copy preview"
      className="flex flex-1 flex-col overflow-hidden bg-slate-100 dark:bg-slate-950"
    >
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onClosePreview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Edit
          </button>

          <div
            role="group"
            aria-label="Preview layout mode"
            className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950"
          >
            <button
              type="button"
              onClick={() => setSpreadMode('duplex')}
              className={[
                'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition',
                spreadMode === 'duplex'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white',
              ].join(' ')}
            >
              <Columns2 className="h-3 w-3" />
              Front / Back
            </button>
            <button
              type="button"
              onClick={() => setSpreadMode('book')}
              className={[
                'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition',
                spreadMode === 'book'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white',
              ].join(' ')}
            >
              <BookOpen className="h-3 w-3" />
              Book Spread
            </button>
          </div>

          {spreadMode === 'duplex' && (
            <button
              type="button"
              onClick={() => setFlipEdge((prev) => (prev === 'long' ? 'short' : 'long'))}
              title="Toggle duplex binding edge orientation"
              className={[
                'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition',
                flipEdge === 'short'
                  ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-200'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
              ].join(' ')}
            >
              <FlipVertical2 className="h-3 w-3" />
              {flipEdge === 'long' ? 'Long-Edge Flip' : 'Short-Edge Flip (180°)'}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSheetScope((prev) => (prev === 'current' ? 'all' : 'current'))}
            className={[
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition',
              sheetScope === 'all'
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
            ].join(' ')}
          >
            <Layers className="h-3 w-3" />
            {sheetScope === 'all' ? `All (${sheets.length})` : 'Single Sheet'}
          </button>

          {sheetScope === 'current' && sheets.length > 1 && (
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
              <button
                type="button"
                disabled={safeSheetIndex <= 0}
                onClick={() =>
                  setManualSheet({
                    syncKey,
                    index: Math.max(0, safeSheetIndex - 1),
                  })
                }
                aria-label="Previous sheet"
                className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 text-[11px] font-medium tabular-nums text-slate-700 dark:text-slate-200">
                Sheet {safeSheetIndex + 1} / {sheets.length}
              </span>
              <button
                type="button"
                disabled={safeSheetIndex >= sheets.length - 1}
                onClick={() =>
                  setManualSheet({
                    syncKey,
                    index: Math.min(sheets.length - 1, safeSheetIndex + 1),
                  })
                }
                aria-label="Next sheet"
                className="rounded p-1 text-slate-600 hover:bg-white disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Preview Sheets */}
      <div className="canvas-desk scrollbar-thin flex-1 space-y-6 overflow-y-auto p-2 sm:p-6">
        {visibleSheets.map((sheet) => (
          <div
            key={`${spreadMode}-${sheet.sheetNumber}`}
            className="mx-auto max-w-5xl rounded-2xl border border-slate-200/90 bg-white/75 p-2 shadow-sm backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/60 sm:p-4"
          >
            <div className="mb-2 flex items-center justify-between px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <span>
                {spreadMode === 'duplex'
                  ? `Physical Sheet ${sheet.sheetNumber}`
                  : `Spread ${sheet.sheetNumber}`}
              </span>
              <span>Tap any page to edit</span>
            </div>

            <div className="relative grid grid-cols-2 gap-2 sm:gap-4">
              {renderSlot(sheet.leftIndex, 'left', sheet)}
              {renderSlot(sheet.rightIndex, 'right', sheet)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
