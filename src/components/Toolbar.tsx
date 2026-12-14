import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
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
  MoreHorizontal,
  MousePointer2,
  PanelLeft,
  PenTool,
  Pencil,
  Redo2,
  Scissors,
  TextCursorInput,
  Type,
  Undo2,
  X,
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
  onPrevPage: () => void;
  onNextPage: () => void;
  onOpenMobileSidebar: () => void;
  isTwoSidePreview: boolean;
  onToggleTwoSidePreview: () => void;
  onOpenReport: () => void;
}

const TOOL_BUTTONS: Array<{
  mode: EditorToolMode;
  label: string;
  shortLabel: string;
  icon: typeof MousePointer2;
}> = [
  { mode: 'view', label: 'Select', shortLabel: 'Select', icon: MousePointer2 },
  {
    mode: 'edit-text',
    label: 'Edit Text',
    shortLabel: 'Edit',
    icon: TextCursorInput,
  },
  { mode: 'crop', label: 'Crop', shortLabel: 'Crop', icon: Crop },
  { mode: 'text', label: 'Add Text', shortLabel: 'Text', icon: Type },
  {
    mode: 'highlight',
    label: 'Highlight',
    shortLabel: 'Mark',
    icon: Highlighter,
  },
  { mode: 'draw', label: 'Draw', shortLabel: 'Draw', icon: Pencil },
  { mode: 'redact', label: 'Whiteout', shortLabel: 'Erase', icon: Eraser },
];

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
  onPrevPage,
  onNextPage,
  onOpenMobileSidebar,
  isTwoSidePreview,
  onToggleTwoSidePreview,
  onOpenReport,
}: ToolbarProps) {
  const [isMobileMoreOpen, setIsMobileMoreOpen] = useState(false);

  return (
    <header className="relative z-20 border-b border-slate-200 bg-white text-slate-800 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
      {/* Slim Mobile Top Bar (< md) */}
      <div className="flex items-center justify-between gap-1.5 px-2.5 py-2 md:hidden">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open pages panel"
            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 active:scale-95 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <PanelLeft className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span className="tabular-nums">
              {activePageNumber}/{pageCount}
            </span>
          </button>

          {pageCount > 1 && (
            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-950">
              <button
                type="button"
                onClick={onPrevPage}
                disabled={activePageNumber <= 1}
                aria-label="Previous page"
                className="rounded p-1 text-slate-600 disabled:opacity-30 dark:text-slate-300"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onNextPage}
                disabled={activePageNumber >= pageCount}
                aria-label="Next page"
                className="rounded p-1 text-slate-600 disabled:opacity-30 dark:text-slate-300"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo"
            className="min-h-[36px] rounded-lg p-2 text-slate-600 disabled:opacity-30 dark:text-slate-300"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo"
            className="min-h-[36px] rounded-lg p-2 text-slate-600 disabled:opacity-30 dark:text-slate-300"
          >
            <Redo2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setIsMobileMoreOpen((prev) => !prev)}
            aria-expanded={isMobileMoreOpen}
            aria-label="More document options"
            className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 p-2 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {isMobileMoreOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <MoreHorizontal className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onExport}
            disabled={isExporting}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs active:scale-95 disabled:opacity-60"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isExporting ? '...' : 'Export'}</span>
          </button>
        </div>
      </div>

      {/* Mobile More Menu Dropdown (< md) */}
      {isMobileMoreOpen && (
        <div className="space-y-3 border-t border-slate-200 bg-slate-50 px-3 py-3 dark:border-slate-800 dark:bg-slate-950 md:hidden">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Zoom
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
              <button
                type="button"
                onClick={onZoomOut}
                aria-label="Zoom out"
                className="rounded p-1.5 text-slate-700 dark:text-slate-200"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="min-w-[3rem] text-center text-xs font-medium tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={onZoomIn}
                aria-label="Zoom in"
                className="rounded p-1.5 text-slate-700 dark:text-slate-200"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onZoomFit}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 dark:text-blue-400"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Fit
              </button>
            </div>
          </div>

          <input
            type="text"
            value={outputFilename}
            onChange={(e) => onOutputFilenameChange(e.target.value)}
            onBlur={onOutputFilenameBlur}
            aria-label="Output PDF filename"
            placeholder="edited-document.pdf"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setIsMobileMoreOpen(false);
                onOpenExtractModal();
              }}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Scissors className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Extract
              {extractSelectionCount > 0 ? ` (${extractSelectionCount})` : ''}
            </button>
            <button
              type="button"
              disabled={isMerging}
              onClick={() => {
                setIsMobileMoreOpen(false);
                onMergePdf();
              }}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <FilePlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              Merge PDF
            </button>
            <button
              type="button"
              onClick={() => {
                setIsMobileMoreOpen(false);
                onUploadNew();
              }}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              New PDF
            </button>
            <button
              type="button"
              onClick={() => {
                setIsMobileMoreOpen(false);
                onOpenReport();
              }}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Flag className="h-3.5 w-3.5" />
              Report
            </button>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Theme
            </span>
            <ThemeToggle
              themeMode={themeMode}
              resolvedTheme={resolvedTheme}
              onCycleTheme={onCycleTheme}
            />
          </div>
        </div>
      )}

      {/* Full Laptop / Desktop Toolbar (md+) */}
      <div className="hidden flex-wrap items-center justify-between gap-2 px-3 py-2 md:flex">
        {/* Left: Brand + New/Merge */}
        <div className="flex items-center gap-2.5">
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
            <span>Merge PDF</span>
          </button>
        </div>

        {/* Center: Undo/Redo, Zoom, Tool Modes, 2-Side Preview, Sign, Extract */}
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
            {TOOL_BUTTONS.map(({ mode, label, icon: Icon }) => {
              const active = !isTwoSidePreview && toolMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChangeToolMode(mode)}
                  aria-pressed={active}
                  title={label}
                  className={[
                    'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition',
                    active
                      ? 'bg-blue-600 text-white shadow-xs dark:bg-blue-600'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white',
                  ].join(' ')}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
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

          <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />

          <button
            type="button"
            onClick={onOpenSignatureModal}
            title="Sign or place image"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
          >
            <PenTool className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span className="hidden lg:inline">Sign / Image</span>
          </button>

          <button
            type="button"
            onClick={onOpenExtractModal}
            title="Extract or split pages"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
          >
            <Scissors className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span>
              Extract
              {extractSelectionCount > 0 ? ` (${extractSelectionCount})` : ''}
            </span>
          </button>
        </div>

        {/* Right: Output Filename + Report + ThemeToggle + Done & Export */}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={outputFilename}
            onChange={(e) => onOutputFilenameChange(e.target.value)}
            onBlur={onOutputFilenameBlur}
            aria-label="Output PDF filename"
            placeholder="edited-document.pdf"
            className="w-40 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-400 dark:focus:bg-slate-950 xl:w-44"
          />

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
      </div>
    </header>
  );
}

interface MobileToolDockProps {
  toolMode: EditorToolMode;
  isTwoSidePreview: boolean;
  onChangeToolMode: (mode: EditorToolMode) => void;
  onOpenSignatureModal: () => void;
  onToggleTwoSidePreview: () => void;
}

export function MobileToolDock({
  toolMode,
  isTwoSidePreview,
  onChangeToolMode,
  onOpenSignatureModal,
  onToggleTwoSidePreview,
}: MobileToolDockProps) {
  return (
    <nav
      aria-label="Mobile editing tools"
      className="scrollbar-thin z-20 flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-slate-200 bg-white px-2 py-1.5 dark:border-slate-800 dark:bg-slate-900 md:hidden"
    >
      {TOOL_BUTTONS.map(({ mode, shortLabel, icon: Icon }) => {
        const active = !isTwoSidePreview && toolMode === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => onChangeToolMode(mode)}
            aria-pressed={active}
            className={[
              'flex min-w-[54px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-medium transition active:scale-95',
              active
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
            ].join(' ')}
          >
            <Icon className="h-4 w-4" />
            <span>{shortLabel}</span>
          </button>
        );
      })}

      <button
        type="button"
        onClick={onOpenSignatureModal}
        className="flex min-w-[54px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-medium text-slate-600 transition hover:bg-slate-100 active:scale-95 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <PenTool className="h-4 w-4 text-blue-600 dark:text-blue-400" />
        <span>Sign</span>
      </button>

      <button
        type="button"
        onClick={onToggleTwoSidePreview}
        aria-pressed={isTwoSidePreview}
        className={[
          'flex min-w-[54px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-medium transition active:scale-95',
          isTwoSidePreview
            ? 'bg-blue-600 text-white shadow-xs'
            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
        ].join(' ')}
      >
        <Columns2 className="h-4 w-4" />
        <span>2-Side</span>
      </button>
    </nav>
  );
}
