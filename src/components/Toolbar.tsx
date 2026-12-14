import {
  Columns2,
  Crop,
  Download,
  Eraser,
  FilePlus,
  FilePlus2,
  Flag,
  Highlighter,
  Loader2,
  Maximize2,
  MousePointer2,
  PanelLeft,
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
  pageCount: number;
  activePageNumber: number;
  onOpenMobileSidebar: () => void;
  isTwoSidePreview: boolean;
  onToggleTwoSidePreview: () => void;
  onOpenReport: () => void;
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
  pageCount,
  activePageNumber,
  onOpenMobileSidebar,
  isTwoSidePreview,
  onToggleTwoSidePreview,
  onOpenReport,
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
      {/* Left: Mobile Pages Drawer Button + Brand + New/Merge */}
      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Open pages panel"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 md:hidden"
        >
          <PanelLeft className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span className="tabular-nums">
            {activePageNumber}/{pageCount}
          </span>
        </button>

        <div className="flex items-center gap-2">
          <img
            src="./favicon.svg"
            alt="PDF Studio"
            className="h-7 w-7 rounded-lg shadow-xs"
          />
          <span className="hidden text-sm font-semibold tracking-tight text-slate-900 dark:text-white xl:inline">
            PDF Studio
          </span>
        </div>

        <div className="hidden h-6 w-px bg-slate-200 dark:bg-slate-700 sm:block" />

        <button
          type="button"
          onClick={onUploadNew}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white sm:px-2.5"
        >
          <FilePlus2 className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
          <span className="hidden sm:inline">New</span>
        </button>

        <button
          type="button"
          onClick={onMergePdf}
          disabled={isMerging}
          title="Append / merge another PDF into this document"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white sm:px-2.5"
        >
          {isMerging ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
          ) : (
            <FilePlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          )}
          <span className="hidden sm:inline">Merge PDF</span>
        </button>
      </div>

      {/* Center: Undo/Redo, Zoom, Tool Modes, 2-Side Preview, Sign, Extract */}
      <div className="scrollbar-thin flex max-w-full items-center gap-1.5 overflow-x-auto py-0.5 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:py-0">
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
            const active = !isTwoSidePreview && toolMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeToolMode(mode)}
                aria-pressed={active}
                title={label}
                className={[
                  'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition sm:px-2.5',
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

        <button
          type="button"
          onClick={onToggleTwoSidePreview}
          aria-pressed={isTwoSidePreview}
          title="Preview 2-side duplex / book copy layout"
          className={[
            'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition',
            isTwoSidePreview
              ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white',
          ].join(' ')}
        >
          <Columns2 className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">2-Side View</span>
        </button>

        <div className="hidden h-6 w-px bg-slate-200 dark:bg-slate-700 sm:block" />

        <button
          type="button"
          onClick={onOpenSignatureModal}
          title="Sign or place image"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <PenTool className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span className="hidden md:inline">Sign / Image</span>
        </button>

        <button
          type="button"
          onClick={onOpenExtractModal}
          title="Extract or split pages"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
        >
          <Scissors className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span className="hidden sm:inline">
            Extract
            {extractSelectionCount > 0 ? ` (${extractSelectionCount})` : ''}
          </span>
        </button>
      </div>

      {/* Right: Output Filename + ThemeToggle + Done & Export */}
      <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
        <input
          type="text"
          value={outputFilename}
          onChange={(e) => onOutputFilenameChange(e.target.value)}
          onBlur={onOutputFilenameBlur}
          aria-label="Output PDF filename"
          placeholder="edited-document.pdf"
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-400 dark:focus:bg-slate-950 sm:w-44 sm:flex-none"
        />

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onOpenReport}
            title="Report an issue or feedback"
            aria-label="Send a report"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
          >
            <Flag className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <span className="hidden xl:inline">Report</span>
          </button>

          <ThemeToggle
            themeMode={themeMode}
            resolvedTheme={resolvedTheme}
            onCycleTheme={onCycleTheme}
          />

          <button
            type="button"
            onClick={onExport}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-60 sm:px-3.5"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isExporting ? 'Exporting...' : 'Done & Export'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
