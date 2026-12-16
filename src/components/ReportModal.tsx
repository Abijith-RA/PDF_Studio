import { useState, type FormEvent } from 'react';
import { AlertCircle, Flag, Loader2, Send, X } from 'lucide-react';
import {
  submitUserReport,
  type ReportCategory,
  type ReportPageContext,
} from '../utils/remoteLogger';

interface ReportModalProps {
  pageContext: ReportPageContext;
  onClose: () => void;
  onSubmitted: () => void;
}

const CATEGORIES: Array<{ id: ReportCategory; label: string }> = [
  { id: 'bug', label: 'Bug / Error' },
  { id: 'ui', label: 'UI / Mobile' },
  { id: 'feature', label: 'Feature Request' },
  { id: 'other', label: 'Other' },
];

export function ReportModal({
  pageContext,
  onClose,
  onSubmitted,
}: ReportModalProps) {
  const [category, setCategory] = useState<ReportCategory>('bug');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedLength = message.trim().length;
  const canSubmit = trimmedLength >= 5 && trimmedLength <= 1000 && !isSubmitting;

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const result = await submitUserReport({
        category,
        message,
        pageContext,
      });

      if (!result.ok) {
        setError(result.error ?? 'Failed to submit report.');
        return;
      }

      onSubmitted();
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs dark:bg-slate-950/75"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
              <Flag className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="report-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Send a Report
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Report a bug, layout issue, or feature idea.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <div>
            <span className="mb-2 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Type
            </span>
            <div className="grid grid-cols-2 gap-2">
              {CATEGORIES.map((item) => {
                const active = category === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCategory(item.id)}
                    aria-pressed={active}
                    className={[
                      'rounded-xl border px-3 py-2 text-xs font-medium transition',
                      active
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-500/20 dark:text-indigo-300'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800',
                    ].join(' ')}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="report-message-input"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Message
              </label>
              <span className="text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                {trimmedLength} / 1000
              </span>
            </div>
            <textarea
              id="report-message-input"
              rows={4}
              maxLength={1000}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                if (error) {
                  setError(null);
                }
              }}
              placeholder="Describe what happened or what you'd like improved..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-indigo-400 sm:text-sm"
            />
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              Do not include passwords, personal data, or PDF contents.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>{isSubmitting ? 'Sending...' : 'Send Report'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
