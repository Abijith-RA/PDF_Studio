import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Check, Layers, RotateCcw } from 'lucide-react';
import type { NormalizedRect } from '../types/pdf';
import { clampNormalizedRect } from '../utils/pdfValidation';

type HandleKind =
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w'
  | 'move'
  | 'create';

interface DragSession {
  kind: HandleKind;
  startClientX: number;
  startClientY: number;
  startRect: NormalizedRect;
  originNormX: number;
  originNormY: number;
}

interface CropOverlayProps {
  initialCrop: NormalizedRect | null;
  canvasWidthPx: number;
  canvasHeightPx: number;
  pageWidthPt: number;
  pageHeightPt: number;
  onApplyCurrent: (crop: NormalizedRect) => void;
  onApplyAll: (crop: NormalizedRect) => void;
  onResetCrop: () => void;
}

const DEFAULT_CROP: NormalizedRect = {
  xRatio: 0.08,
  yRatio: 0.08,
  wRatio: 0.84,
  hRatio: 0.84,
};

const MIN_CROP_RATIO = 0.04;

export function CropOverlay({
  initialCrop,
  canvasWidthPx,
  canvasHeightPx,
  pageWidthPt,
  pageHeightPt,
  onApplyCurrent,
  onApplyAll,
  onResetCrop,
}: CropOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [draftCrop, setDraftCrop] = useState<NormalizedRect>(
    () => initialCrop ?? DEFAULT_CROP,
  );
  const [dragSession, setDragSession] = useState<DragSession | null>(null);

  useEffect(() => {
    if (!dragSession) {
      return;
    }

    const handlePointerMove = (event: globalThis.PointerEvent): void => {
      const container = containerRef.current;
      if (!container) {
        return;
      }
      const bounds = container.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) {
        return;
      }

      const dx = (event.clientX - dragSession.startClientX) / bounds.width;
      const dy = (event.clientY - dragSession.startClientY) / bounds.height;
      const s = dragSession.startRect;

      if (dragSession.kind === 'create') {
        const currX = Math.min(
          1,
          Math.max(0, (event.clientX - bounds.left) / bounds.width),
        );
        const currY = Math.min(
          1,
          Math.max(0, (event.clientY - bounds.top) / bounds.height),
        );
        const x1 = Math.min(dragSession.originNormX, currX);
        const y1 = Math.min(dragSession.originNormY, currY);
        const x2 = Math.max(dragSession.originNormX, currX);
        const y2 = Math.max(dragSession.originNormY, currY);

        setDraftCrop(
          clampNormalizedRect({
            xRatio: x1,
            yRatio: y1,
            wRatio: Math.max(MIN_CROP_RATIO, x2 - x1),
            hRatio: Math.max(MIN_CROP_RATIO, y2 - y1),
          }),
        );
        return;
      }

      if (dragSession.kind === 'move') {
        const nextX = Math.min(1 - s.wRatio, Math.max(0, s.xRatio + dx));
        const nextY = Math.min(1 - s.hRatio, Math.max(0, s.yRatio + dy));
        setDraftCrop({ ...s, xRatio: nextX, yRatio: nextY });
        return;
      }

      let left = s.xRatio;
      let top = s.yRatio;
      let right = s.xRatio + s.wRatio;
      let bottom = s.yRatio + s.hRatio;

      if (dragSession.kind.includes('w')) {
        left = Math.min(right - MIN_CROP_RATIO, Math.max(0, s.xRatio + dx));
      }
      if (dragSession.kind.includes('e')) {
        right = Math.max(left + MIN_CROP_RATIO, Math.min(1, s.xRatio + s.wRatio + dx));
      }
      if (dragSession.kind.includes('n')) {
        top = Math.min(bottom - MIN_CROP_RATIO, Math.max(0, s.yRatio + dy));
      }
      if (dragSession.kind.includes('s')) {
        bottom = Math.max(top + MIN_CROP_RATIO, Math.min(1, s.yRatio + s.hRatio + dy));
      }

      setDraftCrop(
        clampNormalizedRect({
          xRatio: left,
          yRatio: top,
          wRatio: right - left,
          hRatio: bottom - top,
        }),
      );
    };

    const handlePointerUp = (): void => {
      setDragSession(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragSession]);

  const startHandleDrag = (
    kind: HandleKind,
    event: PointerEvent<HTMLElement>,
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    const bounds = containerRef.current?.getBoundingClientRect();
    const originNormX =
      bounds && bounds.width > 0
        ? Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))
        : 0;
    const originNormY =
      bounds && bounds.height > 0
        ? Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height))
        : 0;

    setDragSession({
      kind,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startRect: draftCrop,
      originNormX,
      originNormY,
    });
  };

  const cropWidthPx = Math.round(draftCrop.wRatio * canvasWidthPx);
  const cropHeightPx = Math.round(draftCrop.hRatio * canvasHeightPx);
  const cropWidthPt = Math.round(draftCrop.wRatio * pageWidthPt);
  const cropHeightPt = Math.round(draftCrop.hRatio * pageHeightPt);
  const pctW = Math.round(draftCrop.wRatio * 100);
  const pctH = Math.round(draftCrop.hRatio * 100);

  const handles: Array<{ kind: HandleKind; className: string; label: string }> = [
    { kind: 'nw', className: '-top-1.5 -left-1.5 cursor-nwse-resize', label: 'Top left' },
    {
      kind: 'n',
      className: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize',
      label: 'Top edge',
    },
    { kind: 'ne', className: '-top-1.5 -right-1.5 cursor-nesw-resize', label: 'Top right' },
    {
      kind: 'e',
      className: 'top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize',
      label: 'Right edge',
    },
    {
      kind: 'se',
      className: '-bottom-1.5 -right-1.5 cursor-nwse-resize',
      label: 'Bottom right',
    },
    {
      kind: 's',
      className: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize',
      label: 'Bottom edge',
    },
    {
      kind: 'sw',
      className: '-bottom-1.5 -left-1.5 cursor-nesw-resize',
      label: 'Bottom left',
    },
    {
      kind: 'w',
      className: 'top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize',
      label: 'Left edge',
    },
  ];

  return (
    <div
      ref={containerRef}
      onPointerDown={(e) => startHandleDrag('create', e)}
      className="cursor-crosshair-tool touch-none absolute inset-0 z-20 select-none"
    >
      {/* Shaded exterior strips */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 bg-slate-900/45 dark:bg-slate-950/60"
        style={{ height: `${draftCrop.yRatio * 100}%` }}
      />
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 bg-slate-900/45 dark:bg-slate-950/60"
        style={{ height: `${(1 - draftCrop.yRatio - draftCrop.hRatio) * 100}%` }}
      />
      <div
        className="pointer-events-none absolute left-0 bg-slate-900/45 dark:bg-slate-950/60"
        style={{
          top: `${draftCrop.yRatio * 100}%`,
          height: `${draftCrop.hRatio * 100}%`,
          width: `${draftCrop.xRatio * 100}%`,
        }}
      />
      <div
        className="pointer-events-none absolute right-0 bg-slate-900/45 dark:bg-slate-950/60"
        style={{
          top: `${draftCrop.yRatio * 100}%`,
          height: `${draftCrop.hRatio * 100}%`,
          width: `${(1 - draftCrop.xRatio - draftCrop.wRatio) * 100}%`,
        }}
      />

      {/* Active Crop Frame */}
      <div
        onPointerDown={(e) => startHandleDrag('move', e)}
        style={{
          left: `${draftCrop.xRatio * 100}%`,
          top: `${draftCrop.yRatio * 100}%`,
          width: `${draftCrop.wRatio * 100}%`,
          height: `${draftCrop.hRatio * 100}%`,
        }}
        className="cursor-move-item absolute border-2 border-blue-600 shadow-[0_0_0_1px_rgba(255,255,255,0.85)] dark:border-blue-400 dark:shadow-[0_0_0_1px_rgba(15,23,42,0.85)]"
      >
        {/* Rule-of-thirds guides */}
        <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
          <div className="border-r border-b border-blue-500/30 dark:border-blue-300/30" />
          <div className="border-r border-b border-blue-500/30 dark:border-blue-300/30" />
          <div className="border-b border-blue-500/30 dark:border-blue-300/30" />
          <div className="border-r border-b border-blue-500/30 dark:border-blue-300/30" />
          <div className="border-r border-b border-blue-500/30 dark:border-blue-300/30" />
          <div className="border-b border-blue-500/30 dark:border-blue-300/30" />
          <div className="border-r border-blue-500/30 dark:border-blue-300/30" />
          <div className="border-r border-blue-500/30 dark:border-blue-300/30" />
          <div />
        </div>

        {/* Live Dimensions Pill */}
        <div className="pointer-events-none absolute -top-7 left-0 whitespace-nowrap rounded-md border border-blue-200 bg-white/95 px-2 py-0.5 text-[11px] font-medium text-blue-700 shadow-sm dark:border-blue-500/40 dark:bg-slate-900/95 dark:text-blue-200">
          {cropWidthPx}×{cropHeightPx}px • {cropWidthPt}×{cropHeightPt}pt ({pctW}% ×{' '}
          {pctH}%)
        </div>

        {/* 8-point Resize Handles */}
        {handles.map((h) => (
          <div
            key={h.kind}
            role="slider"
            aria-label={`Resize ${h.label}`}
            aria-valuenow={pctW}
            onPointerDown={(e) => startHandleDrag(h.kind, e)}
            className={`absolute h-4 w-4 rounded-sm border border-white bg-blue-600 shadow-sm dark:border-slate-900 dark:bg-blue-400 md:h-3 md:w-3 ${h.className}`}
          />
        ))}
      </div>

      {/* Floating Crop Action Bar */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="fixed bottom-20 left-1/2 z-30 flex w-[calc(100vw-1.5rem)] max-w-max -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white/95 px-3.5 py-2 shadow-xl backdrop-blur dark:border-slate-700 dark:bg-slate-900/95 dark:shadow-2xl md:bottom-5"
      >
        <span className="mr-1 text-xs font-medium text-slate-600 dark:text-slate-300">
          Crop ({pctW}% × {pctH}%)
        </span>
        <button
          type="button"
          onClick={() => onApplyCurrent(draftCrop)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-blue-700"
        >
          <Check className="h-3.5 w-3.5" />
          Apply to Current Page
        </button>
        <button
          type="button"
          onClick={() => onApplyAll(draftCrop)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
        >
          <Layers className="h-3.5 w-3.5" />
          Apply to All Pages
        </button>
        <button
          type="button"
          onClick={onResetCrop}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Crop
        </button>
      </div>
    </div>
  );
}
