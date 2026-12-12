import { useState, type DragEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Crop,
  FilePlus,
  GripVertical,
  RotateCw,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { PageState } from '../types/pdf';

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
  onOpenExtractModal: () => void;
  onRequestMergePdf: () => void;
  isMerging: boolean;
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
  onOpenExtractModal,
  onRequestMergePdf,
  isMerging,
}: ThumbnailSidebarProps) {
  const canDelete = pages.length > 1;
  const selectedCount = selectedForExtract.size;

  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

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
    <aside
      aria-label="Page thumbnails"
      className="flex h-full w-64 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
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
            <button
              type="button"
              onClick={onOpenExtractModal}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2 py-1 text-[11px] font-medium text-white shadow-2xs transition hover:bg-blue-700"
              title="Extract or cut checked pages"
            >
              <Scissors className="h-3 w-3" />
              {selectedCount}
            </button>
          )}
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
        </div>
      </div>

      <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto p-3">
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
            <div
              key={page.id}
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
                onClick={() => onSelectPage(index)}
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
                  <button
                    type="button"
                    onClick={() => onDeletePage(index)}
                    disabled={!canDelete}
                    title={
                      canDelete
                        ? 'Delete page'
                        : 'Cannot delete the only remaining page'
                    }
                    aria-label={`Delete page ${index + 1}`}
                    className="rounded-md p-1 text-slate-500 transition hover:bg-rose-100 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-400 dark:hover:bg-rose-500/20 dark:hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
