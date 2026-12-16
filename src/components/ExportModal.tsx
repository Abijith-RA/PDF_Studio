import { useState, type FormEvent } from 'react';
import { Download, FileCheck2, Loader2, X } from 'lucide-react';
import { sanitizeFilename } from '../utils/pdfValidation';

interface ExportModalProps {
  initialFilename: string;
  pageCount: number;
  hasFlattenedPages: boolean;
  isExporting: boolean;
  onClose: () => void;
  onConfirmExport: (filename: string) => Promise<void>;
}

export function ExportModal({
  initialFilename,
  pageCount,
  hasFlattenedPages,
  isExporting,
  onClose,
  onConfirmExport,
}: ExportModalProps) {
  const [filename, setFilename] = useState(initialFilename);

  const resolvedFilename = sanitizeFilename(filename);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (isExporting) {
      return;
    }
    void onConfirmExport(resolvedFilename);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs dark:bg-slate-950/75"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <FileCheck2 className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="export-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Export PDF
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {pageCount} page{pageCount === 1 ? '' : 's'}
                {hasFlattenedPages
                  ? ' • Edits flattened cleanly'
                  : ' • Clean export (metadata stripped)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            aria-label="Close export modal"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5">
          <label
            htmlFor="export-filename-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            File name
          </label>
          <input
            id="export-filename-input"
            type="text"
            autoFocus
            maxLength={120}
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
            onBlur={() => setFilename((prev) => sanitizeFilename(prev))}
            onFocus={(e) => e.currentTarget.select()}
            placeholder="edited-document.pdf"
            disabled={isExporting}
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-blue-400 sm:text-sm"
          />
          <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            Saves locally as <span className="font-medium text-slate-700 dark:text-slate-200">{resolvedFilename}</span>
          </p>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 sm:w-auto sm:py-2"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isExporting}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto sm:py-2"
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isExporting ? 'Exporting...' : 'Download PDF'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
