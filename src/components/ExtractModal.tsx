import { useState } from 'react';
import { Download, Loader2, Scissors, X } from 'lucide-react';
import { parsePageRange } from '../utils/pdfValidation';

interface ExtractModalProps {
  totalPages: number;
  preselectedIndices: number[];
  onClose: () => void;
  onExtract: (indices: number[], removeFromCurrent: boolean) => Promise<void>;
}

function indicesToRangeString(indices: number[]): string {
  if (indices.length === 0) {
    return '';
  }
  const sorted = Array.from(new Set(indices)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i];
    if (curr === prev + 1) {
      prev = curr;
    } else {
      ranges.push(start === prev ? `${start + 1}` : `${start + 1}-${prev + 1}`);
      start = curr;
      prev = curr;
    }
  }
  ranges.push(start === prev ? `${start + 1}` : `${start + 1}-${prev + 1}`);
  return ranges.join(', ');
}

export function ExtractModal({
  totalPages,
  preselectedIndices,
  onClose,
  onExtract,
}: ExtractModalProps) {
  const [rangeText, setRangeText] = useState(() =>
    preselectedIndices.length > 0
      ? indicesToRangeString(preselectedIndices)
      : totalPages > 1
        ? `1-${Math.min(2, totalPages)}`
        : '1',
  );
  const [isProcessing, setIsProcessing] = useState(false);

  let parsedIndices: number[] = [];
  let validationError: string | null = null;
  try {
    parsedIndices = parsePageRange(rangeText, totalPages);
  } catch (err: unknown) {
    validationError = err instanceof Error ? err.message : 'Invalid page range.';
  }

  const canCutFromCurrent =
    !validationError &&
    parsedIndices.length > 0 &&
    parsedIndices.length < totalPages;

  const handleRun = async (removeFromCurrent: boolean): Promise<void> => {
    if (validationError || parsedIndices.length === 0) {
      return;
    }
    setIsProcessing(true);
    try {
      await onExtract(parsedIndices, removeFromCurrent);
      onClose();
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="extract-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs dark:bg-slate-950/75"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <Scissors className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="extract-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Cut / Extract Pages
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Document currently has {totalPages} page{totalPages === 1 ? '' : 's'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5">
          <label
            htmlFor="page-range-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Page Range (e.g.,{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-blue-700 dark:bg-slate-800 dark:text-blue-300">
              1-3, 5, 7-8
            </code>
            )
          </label>
          <input
            id="page-range-input"
            type="text"
            value={rangeText}
            onChange={(e) => setRangeText(e.target.value)}
            placeholder="1-3, 5"
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-blue-400 sm:text-sm"
          />

          {validationError ? (
            <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">
              {validationError}
            </p>
          ) : (
            <p className="mt-2 text-xs text-emerald-600 dark:text-emerald-400">
              Ready to process {parsedIndices.length} page
              {parsedIndices.length === 1 ? '' : 's'}:{' '}
              {parsedIndices.map((idx) => idx + 1).join(', ')}
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleRun(true)}
            disabled={!canCutFromCurrent || isProcessing}
            title={
              canCutFromCurrent
                ? 'Download selected pages and remove them from current document'
                : 'At least 1 page must remain in the current document to cut'
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25"
          >
            <Scissors className="h-3.5 w-3.5" />
            Cut &amp; Download
          </button>
          <button
            type="button"
            onClick={() => void handleRun(false)}
            disabled={Boolean(validationError) || parsedIndices.length === 0 || isProcessing}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isProcessing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Extract PDF
          </button>
        </div>
      </div>
    </div>
  );
}
