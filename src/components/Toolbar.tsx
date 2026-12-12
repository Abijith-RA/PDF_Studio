import {
  Crop,
  Download,
  Eraser,
  FilePlus2,
  Loader2,
  Maximize2,
  MousePointer2,
  Redo2,
  Scissors,
  ShieldCheck,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { EditorToolMode } from '../types/pdf';

interface ToolbarProps {
  toolMode: EditorToolMode;
  onChangeToolMode: (mode: EditorToolMode) => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onUploadNew: () => void;
  onOpenExtractModal: () => void;
  extractSelectionCount: number;
  outputFilename: string;
  onOutputFilenameChange: (name: string) => void;
  onOutputFilenameBlur: () => void;
  onExport: () => void;
  isExporting: boolean;
}

export function Toolbar({
  toolMode,
  onChangeToolMode,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onUploadNew,
  onOpenExtractModal,
  extractSelectionCount,
  outputFilename,
  onOutputFilenameChange,
  onOutputFilenameBlur,
  onExport,
  isExporting,
}: ToolbarProps) {
  const toolButtons: Array<{
    mode: EditorToolMode;
    label: string;
    icon: typeof MousePointer2;
  }> = [
    { mode: 'view', label: 'View / Select', icon: MousePointer2 },
    { mode: 'crop', label: 'Crop', icon: Crop },
    { mode: 'text', label: 'Add Text', icon: Type },
    { mode: 'redact', label: 'Whiteout', icon: Eraser },
  ];

  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2.5 shadow-sm">
      {/* Left: Brand + Upload New + Undo/Redo */}
      <div className="flex items-center gap-2">
        <div className="hidden items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300 xl:flex">
          <ShieldCheck className="h-3.5 w-3.5" />
          PDF Studio
        </div>

        <button
          type="button"
          onClick={onUploadNew}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          <span>Upload New</span>
        </button>

        <div className="h-5 w-px bg-slate-800" />

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Redo2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Center: Tool Modes & Zoom */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Editor tools"
          className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-1"
        >
          {toolButtons.map(({ mode, label, icon: Icon }) => {
            const active = toolMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeToolMode(mode)}
                aria-pressed={active}
                className={[
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white',
                ].join(' ')}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-1">
          <button
            type="button"
            onClick={onZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className="rounded-lg p-1 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[3.25rem] text-center text-xs font-medium tabular-nums text-slate-200">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={onZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className="rounded-lg p-1 text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomFit}
            title="Fit page width"
            aria-label="Fit width"
            className="ml-0.5 inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <Maximize2 className="h-3 w-3" />
            Fit
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenExtractModal}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
        >
          <Scissors className="h-3.5 w-3.5 text-indigo-400" />
          <span>
            Cut / Extract
            {extractSelectionCount > 0 ? ` (${extractSelectionCount})` : ''}
          </span>
        </button>
      </div>

      {/* Right: Output Filename + Done & Export */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={outputFilename}
          onChange={(e) => onOutputFilenameChange(e.target.value)}
          onBlur={onOutputFilenameBlur}
          aria-label="Output PDF filename"
          placeholder="edited-document.pdf"
          className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none sm:w-48"
        />

        <button
          type="button"
          onClick={onExport}
          disabled={isExporting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isExporting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="h-3.5 w-3.5" />
          )}
          <span>{isExporting ? 'Exporting...' : 'Done & Export'}</span>
        </button>
      </div>
    </header>
  );
}
