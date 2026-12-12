import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  FileText,
  Loader2,
  Lock,
  Scissors,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';

interface UploadDropzoneProps {
  onFileSelected: (file: File) => void;
  isLoading: boolean;
  errorMessage: string | null;
}

export function UploadDropzone({
  onFileSelected,
  isLoading,
  errorMessage,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const openFilePicker = (): void => {
    if (!isLoading) {
      inputRef.current?.click();
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    // Reset value so selecting the same filename again still triggers onChange
    event.target.value = '';
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    if (!isLoading) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (isLoading) {
      return;
    }
    const file = event.dataTransfer.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openFilePicker();
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-4 py-10 text-slate-100">
      <div className="w-full max-w-2xl">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-medium text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            100% Client-Side • Zero Uploads • Strict CSP
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            PDF Studio
          </h1>
          <p className="mt-2 text-sm text-slate-400 sm:text-base">
            Cut, extract, reorder, rotate, crop, redact, and annotate PDFs directly in
            your browser memory.
          </p>
        </div>

        <div
          role="button"
          tabIndex={0}
          aria-label="Upload a PDF file by clicking or dragging and dropping"
          aria-busy={isLoading}
          onClick={openFilePicker}
          onKeyDown={handleKeyDown}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={[
            'group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center transition-all focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:ring-offset-2 focus:ring-offset-slate-950 sm:p-14',
            isDragging
              ? 'border-indigo-400 bg-indigo-500/10 shadow-lg shadow-indigo-500/10'
              : 'border-slate-700 bg-slate-900/70 hover:border-indigo-500/70 hover:bg-slate-900',
            isLoading ? 'pointer-events-none opacity-80' : '',
          ].join(' ')}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,application/pdf"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30 transition group-hover:scale-105 group-hover:bg-indigo-500/20">
            {isLoading ? (
              <Loader2 className="h-8 w-8 animate-spin" />
            ) : (
              <UploadCloud className="h-8 w-8" />
            )}
          </div>

          <p className="text-base font-semibold text-white sm:text-lg">
            {isLoading
              ? 'Validating and rendering PDF pages...'
              : 'Drop your PDF here, or click to browse'}
          </p>
          <p className="mt-1.5 text-xs text-slate-400 sm:text-sm">
            Supports standard unencrypted <code className="text-slate-300">.pdf</code>{' '}
            files up to 100 MB
          </p>

          {!isLoading && (
            <span className="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition group-hover:bg-indigo-500">
              <FileText className="h-4 w-4" />
              Choose PDF File
            </span>
          )}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <p className="font-medium text-rose-100">Could not open PDF</p>
              <p className="mt-0.5 text-rose-200/90">{errorMessage}</p>
            </div>
          </div>
        )}

        <div className="mt-8 grid grid-cols-1 gap-3 text-xs text-slate-400 sm:grid-cols-3">
          <div className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <Lock className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>Zero server calls (`connect-src: none`)</span>
          </div>
          <div className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <Scissors className="h-4 w-4 shrink-0 text-indigo-400" />
            <span>Cut, extract, crop, rotate & reorder</span>
          </div>
          <div className="flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3">
            <ShieldCheck className="h-4 w-4 shrink-0 text-cyan-400" />
            <span>Metadata stripped on clean export</span>
          </div>
        </div>
      </div>
    </div>
  );
}
