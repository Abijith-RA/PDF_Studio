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
  UploadCloud,
} from 'lucide-react';
import type { ResolvedTheme, ThemeMode } from '../hooks/useTheme';
import { ThemeToggle } from './ThemeToggle';

interface UploadDropzoneProps {
  onFileSelected: (file: File) => void;
  isLoading: boolean;
  errorMessage: string | null;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onCycleTheme: () => void;
}

export function UploadDropzone({
  onFileSelected,
  isLoading,
  errorMessage,
  themeMode,
  resolvedTheme,
  onCycleTheme,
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
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <ThemeToggle
          themeMode={themeMode}
          resolvedTheme={resolvedTheme}
          onCycleTheme={onCycleTheme}
        />
      </div>

      <div className="w-full max-w-2xl">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-4xl">
            PDF Studio
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 sm:text-base">
            Do your PDF thing without any hesitation.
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
            'group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-10 text-center shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:ring-offset-slate-50 dark:focus:ring-offset-slate-950 sm:p-14',
            isDragging
              ? 'border-blue-500 bg-blue-50/80 shadow-md shadow-blue-500/10 dark:border-blue-400 dark:bg-blue-500/10'
              : 'border-slate-300 bg-white hover:border-blue-500 hover:bg-slate-50/60 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-blue-400 dark:hover:bg-slate-900/80',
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

          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 ring-1 ring-blue-200 transition group-hover:scale-105 group-hover:bg-blue-100/80 dark:bg-blue-500/15 dark:text-blue-400 dark:ring-blue-500/30 dark:group-hover:bg-blue-500/20">
            {isLoading ? (
              <Loader2 className="h-8 w-8 animate-spin" />
            ) : (
              <UploadCloud className="h-8 w-8" />
            )}
          </div>

          <p className="text-base font-semibold text-slate-900 dark:text-white sm:text-lg">
            {isLoading
              ? 'Validating and rendering PDF pages...'
              : 'Drop your PDF here, or click to browse'}
          </p>

          {!isLoading && (
            <span className="mt-6 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white shadow-xs transition group-hover:bg-blue-700">
              <FileText className="h-4 w-4" />
              Choose PDF File
            </span>
          )}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <p className="font-medium text-rose-900 dark:text-rose-100">
                Could not open PDF
              </p>
              <p className="mt-0.5 text-rose-700 dark:text-rose-200/90">
                {errorMessage}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
