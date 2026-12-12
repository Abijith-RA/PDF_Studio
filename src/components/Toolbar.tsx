import {
  Crop,
  Download,
  Eraser,
  FilePlus,
  FilePlus2,
  FileText,
  Highlighter,
  Loader2,
  Maximize2,
  MousePointer2,
  PenTool,
  Pencil,
  Redo2,
  Scissors,
  TextCursorInput,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ResolvedTheme, ThemeMode } from '../hooks/useTheme';
import type { EditorToolMode } from '../types/pdf';
import { ThemeToggle } from './ThemeToggle';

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
  onMergePdf: () => void;
  isMerging: boolean;
  onOpenSignatureModal: () => void;
  onOpenExtractModal: () => void;
  extractSelectionCount: number;
  outputFilename: string;
  onOutputFilenameChange: (name: string) => void;
  onOutputFilenameBlur: () => void;
  onExport: () => void;
  isExporting: boolean;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onCycleTheme: () => void;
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
  onMergePdf,
  isMerging,
  onOpenSignatureModal,
  onOpenExtractModal,
  extractSelectionCount,
  outputFilename,
  onOutputFilenameChange,
  onOutputFilenameBlur,
  onExport,
  isExporting,
  themeMode,
  resolvedTheme,
  onCycleTheme,
}: ToolbarProps) {
  const toolButtons: Array<{
    mode: EditorToolMode;
    label: string;
    icon: typeof MousePointer2;
  }> = [
    { mode: 'view', label: 'Select', icon: MousePointer2 },
    { mode: 'edit-text', label: 'Edit Text', icon: TextCursorInput },
    { mode: 'crop', label: 'Crop', icon: Crop },
    { mode: 'text', label: 'Add Text', icon: Type },
    { mode: 'highlight', label: 'Highlight', icon: Highlighter },
    { mode: 'draw', label: 'Draw', icon: Pencil },
    { mode: 'redact', label: 'Whiteout', icon: Eraser },
  ];

  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 text-slate-800 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
      {/* Left: Brand Title/Icon + Upload PDF */}
      <div className="flex items-center gap-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs">
            <FileText className="h-4 w-4" />
          </div>
          <span className="hidden text-sm font-semibold tracking-tight text-slate-900 dark:text-white xl:inline">
            PDF Studio
          </span>
        </div>

        <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />

        <button
          type="button"
          onClick={onUploadNew}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <FilePlus2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
          <span>New</span>
        </button>

        <button
          type="button"
          onClick={onMergePdf}
          disabled={isMerging}
          title="Append / merge another PDF into this document"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          {isMerging ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
          ) : (
            <FilePlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          )}
          <span className="hidden sm:inline">Merge PDF</span>
        </button>
      </div>

      {/* Center: Undo/Redo, Zoom, Tool Modes, Extract Pages */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <Redo2 className="h-4 w-4" />
          </button>
        </div>

        <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />

        <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
          <button
            type="button"
            onClick={onZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className="rounded-md p-1 text-slate-600 transition hover:bg-white hover:text-slate-900 hover:shadow-xs dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[3.1rem] text-center text-xs font-medium tabular-nums text-slate-700 dark:text-slate-200">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={onZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className="rounded-md p-1 text-slate-600 transition hover:bg-white hover:text-slate-900 hover:shadow-xs dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomFit}
            title="Fit page width"
            aria-label="Fit width"
            className="ml-0.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-white hover:text-slate-900 hover:shadow-xs dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <Maximize2 className="h-3 w-3" />
            Fit
          </button>
        </div>

        <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />

        <div
          role="group"
          aria-label="Editor tools"
          className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950"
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
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition',
                  active
                    ? 'bg-blue-600 text-white shadow-xs dark:bg-blue-600'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white',
                ].join(' ')}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />

        <button
          type="button"
          onClick={onOpenSignatureModal}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <PenTool className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span className="hidden md:inline">Sign / Image</span>
        </button>

        <button
          type="button"
          onClick={onOpenExtractModal}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <Scissors className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span>
            Extract
            {extractSelectionCount > 0 ? ` (${extractSelectionCount})` : ''}
          </span>
        </button>
      </div>

      {/* Right: Output Filename + ThemeToggle + Done & Export */}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={outputFilename}
          onChange={(e) => onOutputFilenameChange(e.target.value)}
          onBlur={onOutputFilenameBlur}
          aria-label="Output PDF filename"
          placeholder="edited-document.pdf"
          className="w-36 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-400 dark:focus:bg-slate-950 sm:w-44"
        />

        <ThemeToggle
          themeMode={themeMode}
          resolvedTheme={resolvedTheme}
          onCycleTheme={onCycleTheme}
        />

        <button
          type="button"
          onClick={onExport}
          disabled={isExporting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-60"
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
