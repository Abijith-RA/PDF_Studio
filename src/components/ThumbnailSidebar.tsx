import { useState, type DragEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Crop,
  FilePlus,
  FilePlus2,
  GripVertical,
  Loader2,
  Plus,
  RotateCw,
  Scissors,
  Trash2,
  X,
} from 'lucide-react';
import type { PageState } from '../types/pdf';
import type { BlankPageColor, BlankPagePreset } from '../utils/blankPage';

interface ThumbnailSidebarProps {
  pages: PageState[];
  activePageIndex: number;
  selectedForExtract: Set<number>;
  onSelectPage: (index: number) => void;
  onToggleExtractSelect: (index: number) => void;
  onMovePage: (index: number, direction: 'up' | 'down') => void;
  onReorderPage: (fromIndex: number, toIndex: number) => void;
  onDuplicatePage: (index: number) => void;
  onRotatePage: (index: number) => void;
  onDeletePage: (index: number) => void;
  onDeleteSelectedPages: () => void;
  onOpenExtractModal: () => void;
  onRequestMergePdf: () => void;
  isMerging: boolean;
  onAddBlankPage: (
    color: BlankPageColor,
    preset: BlankPagePreset,
    insertAfterIndex?: number,
  ) => void;
  isAddingBlankPage: boolean;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
}

export function ThumbnailSidebar({
  pages,
  activePageIndex,
  selectedForExtract,
  onSelectPage,
  onToggleExtractSelect,
  onMovePage,
  onReorderPage,
  onDuplicatePage,
  onRotatePage,
  onDeletePage,
  onDeleteSelectedPages,
  onOpenExtractModal,
  onRequestMergePdf,
  isMerging,
  onAddBlankPage,
  isAddingBlankPage,
  isMobileOpen,
  onCloseMobile,
}: ThumbnailSidebarProps) {
  const isLastRemainingPage = pages.length <= 1;
  const selectedCount = selectedForExtract.size;

  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [isBlankMenuOpen, setIsBlankMenuOpen] = useState(false);
  const [blankPreset, setBlankPreset] = useState<BlankPagePreset>('match');
  const [activeInsertAfter, setActiveInsertAfter] = useState<number | null>(null);
  const [confirmCloseIndex, setConfirmCloseIndex] = useState<number | null>(null);

  const renderInsertDivider = (insertAfter: number, ariaLabel: string) => {
    const isOpen = activeInsertAfter === insertAfter;

    if (isOpen) {
      return (
        <div
          key={`insert-open-${insertAfter}`}
          className="flex items-center justify-between gap-1 rounded-xl border border-blue-200 bg-blue-50/70 p-1.5 dark:border-blue-500/40 dark:bg-blue-950/50"
        >
          <button
            type="button"
            disabled={isAddingBlankPage}
            onClick={() => {
              onAddBlankPage('white', blankPreset, insertAfter);
              setActiveInsertAfter(null);
            }}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 shadow-2xs transition hover:bg-slate-100 disabled:opacity-50"
          >
            <span className="h-2.5 w-2 rounded-[2px] border border-slate-300 bg-white" />
            White
          </button>
          <button
            type="button"
            disabled={isAddingBlankPage}
            onClick={() => {
              onAddBlankPage('black', blankPreset, insertAfter);
              setActiveInsertAfter(null);
            }}
            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-black disabled:opacity-50"
          >
            <span className="h-2.5 w-2 rounded-[2px] border border-slate-500 bg-black" />
            Black
          </button>
          <button
            type="button"
            onClick={() => setActiveInsertAfter(null)}
            aria-label="Cancel insert page"
            className="rounded-lg p-1 text-slate-500 hover:bg-white/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      );
    }

    return (
      <div
        key={`insert-${insertAfter}`}
        className="group/insert relative flex h-4 items-center justify-center"
      >
        <div className="h-px w-full bg-slate-200/80 transition group-hover/insert:bg-blue-400/70 dark:bg-slate-800 dark:group-hover/insert:bg-blue-500/50" />
        <button
          type="button"
          disabled={isAddingBlankPage}
          onClick={() => setActiveInsertAfter(insertAfter)}
          title={ariaLabel}
          aria-label={ariaLabel}
          className="absolute inline-flex h-5 items-center gap-1 rounded-full border border-slate-200 bg-white px-1.5 text-[10px] font-medium text-slate-500 shadow-2xs transition hover:border-blue-500 hover:bg-blue-600 hover:text-white focus:border-blue-500 focus:bg-blue-600 focus:text-white focus:outline-none disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400 dark:hover:border-blue-400 dark:hover:bg-blue-600 dark:hover:text-white"
        >
          <Plus className="h-3 w-3" />
          <span className="hidden group-hover/insert:inline">Add</span>
        </button>
      </div>
    );
  };

  const handleDragStart = (index: number, event: DragEvent<HTMLDivElement>): void => {
    setDraggedIndex(index);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (index: number, event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropTargetIndex !== index) {
      setDropTargetIndex(index);
    }
  };

  const handleDrop = (targetIndex: number, event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const raw = event.dataTransfer.getData('text/plain');
    const parsedFrom = draggedIndex ?? Number.parseInt(raw, 10);
    setDraggedIndex(null);
    setDropTargetIndex(null);

    if (!Number.isNaN(parsedFrom) && parsedFrom !== targetIndex) {
      onReorderPage(parsedFrom, targetIndex);
    }
  };

  const handleDragEnd = (): void => {
    setDraggedIndex(null);
    setDropTargetIndex(null);
  };

  return (
    <>
      {isMobileOpen && (
        <div
          aria-hidden="true"
          onClick={onCloseMobile}
          className="fixed inset-0 z-30 bg-slate-900/45 backdrop-blur-xs md:hidden"
        />
      )}

      <aside
        aria-label="Page thumbnails"
        className={[
          'fixed inset-y-0 left-0 z-40 flex h-full w-72 shrink-0 flex-col border-r border-slate-200 bg-white shadow-2xl transition-transform duration-200 dark:border-slate-800 dark:bg-slate-900 md:static md:z-auto md:w-64 md:translate-x-0 md:shadow-none',
          isMobileOpen ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        <div className="border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
          <div className="flex items-center justify-between gap-1.5">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Pages ({pages.length})
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {selectedCount > 0 ? `${selectedCount} checked` : 'Drag to reorder'}
              </p>
            </div>

            <div className="flex items-center gap-1">
              {selectedCount > 0 && (
                <>
                  <button
                    type="button"
                    onClick={onOpenExtractModal}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-blue-700"
                    title="Extract or cut checked pages"
                  >
                    <Scissors className="h-3 w-3" />
                    {selectedCount}
                  </button>
                  <button
                    type="button"
                    onClick={onDeleteSelectedPages}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-1.5 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25"
                    title={
                      selectedCount >= pages.length
                        ? 'Delete all pages & close PDF'
                        : `Delete ${selectedCount} checked page(s)`
                    }
                    aria-label="Delete checked pages"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setIsBlankMenuOpen((prev) => !prev)}
                disabled={isAddingBlankPage}
                aria-expanded={isBlankMenuOpen}
                title="Insert a blank white or solid black page"
                className={[
                  'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50',
                  isBlankMenuOpen
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700',
                ].join(' ')}
              >
                {isAddingBlankPage ? (
                  <Loader2 className="h-3 w-3 animate-spin text-blue-600 dark:text-blue-400" />
                ) : (
                  <FilePlus2 className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                )}
                Blank
              </button>
              <button
                type="button"
                onClick={onRequestMergePdf}
                disabled={isMerging}
                title="Append another PDF file to this document"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FilePlus className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                Merge
              </button>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close pages drawer"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white md:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {isBlankMenuOpen && (
            <div className="mt-2.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  Insert Page Size
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'match', label: 'Match' },
                      { id: 'a4', label: 'A4' },
                      { id: 'letter', label: 'Letter' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBlankPreset(opt.id)}
                      className={[
                        'rounded px-1.5 py-0.5 text-[10px] font-medium transition',
                        blankPreset === opt.id
                          ? 'bg-blue-600 text-white'
                          : 'bg-white text-slate-600 hover:bg-slate-200/70 dark:bg-slate-800 dark:text-slate-300',
                      ].join(' ')}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isAddingBlankPage}
                  onClick={() => {
                    onAddBlankPage('white', blankPreset);
                    setIsBlankMenuOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-800 shadow-2xs transition hover:bg-slate-100 dark:border-slate-600"
                >
                  <span className="h-3 w-2.5 rounded-[2px] border border-slate-300 bg-white" />
                  White Blank
                </button>
                <button
                  type="button"
                  disabled={isAddingBlankPage}
                  onClick={() => {
                    onAddBlankPage('black', blankPreset);
                    setIsBlankMenuOpen(false);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-medium text-white shadow-2xs transition hover:bg-black"
                >
                  <span className="h-3 w-2.5 rounded-[2px] border border-slate-500 bg-black" />
                  Black Page
                </button>
              </div>
            </div>
          )}
        </div>

      <div className="scrollbar-thin flex-1 space-y-1.5 overflow-y-auto p-3">
        {renderInsertDivider(-1, 'Insert page before Page 1')}
        {pages.map((page, index) => {
          const isActive = index === activePageIndex;
          const isChecked = selectedForExtract.has(index);
          const isDragging = draggedIndex === index;
          const isDropTarget =
            dropTargetIndex === index && draggedIndex !== null && draggedIndex !== index;
          const editCount =
            page.texts.length +
            page.redactions.length +
            page.editedTexts.length +
            page.stamps.length +
            page.highlights.length +
            page.drawings.length;

          return (
            <div key={page.id} className="space-y-1.5">
              <div
                draggable
                onDragStart={(e) => handleDragStart(index, e)}
                onDragOver={(e) => handleDragOver(index, e)}
                onDrop={(e) => handleDrop(index, e)}
                onDragEnd={handleDragEnd}
                className={[
                  'group rounded-xl border p-2 transition',
                isDragging ? 'opacity-50' : '',
                isDropTarget
                  ? 'border-blue-500 ring-2 ring-blue-500/40'
                  : isActive
                    ? 'border-blue-600 bg-blue-50/60 ring-2 ring-blue-600 shadow-sm dark:border-blue-500 dark:bg-blue-950/50 dark:ring-blue-500'
                    : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-slate-700',
              ].join(' ')}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <GripVertical
                    aria-hidden="true"
                    className="h-3.5 w-3.5 cursor-grab text-slate-400 active:cursor-grabbing"
                  />
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => onToggleExtractSelect(index)}
                      aria-label={`Select page ${index + 1} for extraction`}
                      className="h-3.5 w-3.5 rounded border-slate-300 bg-white text-blue-600 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-900 dark:text-blue-500"
                    />
                    <span>Page {index + 1}</span>
                  </label>
                </div>

                <div className="flex items-center gap-1">
                  {page.crop && (
                    <span
                      title="Page cropped"
                      className="rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
                    >
                      <Crop className="inline h-2.5 w-2.5" />
                    </span>
                  )}
                  {editCount > 0 && (
                    <span
                      title={`${editCount} edit(s)`}
                      className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                    >
                      {editCount}
                    </span>
                  )}
                  {page.rotation !== 0 && (
                    <span className="rounded bg-slate-200 px-1 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {page.rotation}°
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onSelectPage(index);
                  onCloseMobile();
                }}
                className="relative flex w-full items-center justify-center overflow-hidden rounded-lg bg-slate-100 p-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-slate-900"
              >
                {page.thumbnailUrl ? (
                  <img
                    src={page.thumbnailUrl}
                    alt={`Page ${index + 1} preview`}
                    style={{
                      transform: `rotate(${page.rotation}deg)`,
                    }}
                    className="max-h-36 w-auto rounded bg-white object-contain shadow-sm ring-1 ring-slate-200/80 transition-transform duration-150 dark:ring-slate-700"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-32 w-24 items-center justify-center rounded bg-slate-200 text-xs text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    Rendering...
                  </div>
                )}
              </button>

              <div className="mt-2 flex items-center justify-between gap-1">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => onMovePage(index, 'up')}
                    disabled={index === 0}
                    title="Move page up"
                    aria-label={`Move page ${index + 1} up`}
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onMovePage(index, 'down')}
                    disabled={index === pages.length - 1}
                    title="Move page down"
                    aria-label={`Move page ${index + 1} down`}
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => onDuplicatePage(index)}
                    title="Duplicate page"
                    aria-label={`Duplicate page ${index + 1}`}
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRotatePage(index)}
                    title="Rotate 90° clockwise"
                    aria-label={`Rotate page ${index + 1} clockwise`}
                    className="rounded-md p-1 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  {confirmCloseIndex === index && isLastRemainingPage ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmCloseIndex(null);
                          onDeletePage(index);
                        }}
                        className="rounded-md bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white transition hover:bg-rose-700"
                      >
                        Close PDF?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCloseIndex(null)}
                        className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (isLastRemainingPage) {
                          setConfirmCloseIndex(index);
                        } else {
                          onDeletePage(index);
                        }
                      }}
                      title={
                        isLastRemainingPage
                          ? 'Delete last page & close document'
                          : 'Delete page'
                      }
                      aria-label={`Delete page ${index + 1}`}
                      className="rounded-md p-1 text-slate-500 transition hover:bg-rose-100 hover:text-rose-700 dark:text-slate-400 dark:hover:bg-rose-500/20 dark:hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              </div>
              {renderInsertDivider(
                index,
                `Insert blank or black page after Page ${index + 1}`,
              )}
            </div>
          );
        })}
      </div>
    </aside>
    </>
  );
}
