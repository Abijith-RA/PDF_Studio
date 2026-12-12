import { ArrowDown, ArrowUp, Crop, RotateCw, Scissors, Trash2 } from 'lucide-react';
import type { PageState } from '../types/pdf';

interface ThumbnailSidebarProps {
  pages: PageState[];
  activePageIndex: number;
  selectedForExtract: Set<number>;
  onSelectPage: (index: number) => void;
  onToggleExtractSelect: (index: number) => void;
  onMovePage: (index: number, direction: 'up' | 'down') => void;
  onRotatePage: (index: number) => void;
  onDeletePage: (index: number) => void;
  onOpenExtractModal: () => void;
}

export function ThumbnailSidebar({
  pages,
  activePageIndex,
  selectedForExtract,
  onSelectPage,
  onToggleExtractSelect,
  onMovePage,
  onRotatePage,
  onDeletePage,
  onOpenExtractModal,
}: ThumbnailSidebarProps) {
  const canDelete = pages.length > 1;
  const selectedCount = selectedForExtract.size;

  return (
    <aside
      aria-label="Page thumbnails"
      className="flex h-full w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900/90"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Pages ({pages.length})
          </h2>
          <p className="text-[11px] text-slate-500">
            {selectedCount > 0 ? `${selectedCount} checked for extract` : 'Select to edit'}
          </p>
        </div>
        {selectedCount > 0 && (
          <button
            type="button"
            onClick={onOpenExtractModal}
            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600/90 px-2 py-1 text-[11px] font-medium text-white transition hover:bg-indigo-500"
            title="Extract or cut checked pages"
          >
            <Scissors className="h-3 w-3" />
            Extract ({selectedCount})
          </button>
        )}
      </div>

      <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto p-3">
        {pages.map((page, index) => {
          const isActive = index === activePageIndex;
          const isChecked = selectedForExtract.has(index);
          const editCount = page.texts.length + page.redactions.length;

          return (
            <div
              key={page.id}
              className={[
                'group rounded-xl border p-2 transition',
                isActive
                  ? 'border-indigo-500 bg-indigo-500/10 shadow-md shadow-indigo-500/10'
                  : 'border-slate-800 bg-slate-950/60 hover:border-slate-700',
              ].join(' ')}
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-300">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggleExtractSelect(index)}
                    aria-label={`Select page ${index + 1} for extraction`}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-400"
                  />
                  <span>Page {index + 1}</span>
                </label>

                <div className="flex items-center gap-1">
                  {page.crop && (
                    <span
                      title="Page cropped"
                      className="rounded bg-cyan-500/20 px-1 py-0.5 text-[10px] font-medium text-cyan-300"
                    >
                      <Crop className="inline h-2.5 w-2.5" />
                    </span>
                  )}
                  {editCount > 0 && (
                    <span
                      title={`${editCount} overlay edit(s)`}
                      className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                    >
                      {editCount}
                    </span>
                  )}
                  {page.rotation !== 0 && (
                    <span className="rounded bg-slate-800 px-1 py-0.5 text-[10px] text-slate-300">
                      {page.rotation}°
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectPage(index)}
                className="relative flex w-full items-center justify-center overflow-hidden rounded-lg bg-slate-900 p-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                {page.thumbnailUrl ? (
                  <img
                    src={page.thumbnailUrl}
                    alt={`Page ${index + 1} preview`}
                    style={{
                      transform: `rotate(${page.rotation}deg)`,
                    }}
                    className="max-h-36 w-auto rounded bg-white object-contain shadow transition-transform duration-150"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-32 w-24 items-center justify-center rounded bg-slate-800 text-xs text-slate-400">
                    Rendering...
                  </div>
                )}
              </button>

              <div className="mt-2 flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onMovePage(index, 'up')}
                    disabled={index === 0}
                    title="Move page up"
                    aria-label={`Move page ${index + 1} up`}
                    className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onMovePage(index, 'down')}
                    disabled={index === pages.length - 1}
                    title="Move page down"
                    aria-label={`Move page ${index + 1} down`}
                    className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onRotatePage(index)}
                    title="Rotate 90° clockwise"
                    aria-label={`Rotate page ${index + 1} clockwise`}
                    className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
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
                    className="rounded-md p-1 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-30"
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
