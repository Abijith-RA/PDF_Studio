import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Columns2,
  Download,
  FileText,
  Flag,
  Layers,
  Loader2,
  Lock,
  Menu,
  PenTool,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  TextCursorInput,
  Upload,
  UploadCloud,
  X,
  Zap,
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
  onOpenReport: () => void;
}

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Upload',
    desc: 'Select or drag any PDF file straight from your device.',
    icon: Upload,
  },
  {
    step: '02',
    title: 'Edit',
    desc: 'Modify text, sign, whiteout, crop, rotate, or add pages.',
    icon: SlidersHorizontal,
  },
  {
    step: '03',
    title: 'Download',
    desc: 'Export a clean, ready-to-share PDF back to your device.',
    icon: Download,
  },
] as const;

const TOOLS_GRID = [
  {
    title: 'Edit text',
    desc: 'Click directly on existing PDF text to edit, restyle, or remove it.',
    icon: TextCursorInput,
  },
  {
    title: 'Merge',
    desc: 'Combine multiple PDF documents and reorder pages by dragging.',
    icon: Layers,
  },
  {
    title: 'Split',
    desc: 'Select specific pages or ranges and extract them into a new PDF.',
    icon: Scissors,
  },
  {
    title: 'Rotate & Crop',
    desc: 'Rotate pages 90 degrees or trim margins cleanly on export.',
    icon: RotateCw,
  },
  {
    title: 'Sign',
    desc: 'Draw your handwritten signature or insert an image stamp.',
    icon: PenTool,
  },
  {
    title: 'Blank & 2-Side',
    desc: 'Insert white or black pages and preview front/back duplex copies.',
    icon: Columns2,
  },
] as const;

const FEATURES_LIST = [
  {
    title: 'Free',
    desc: 'Every core PDF tool is free to use with no watermarks or paywalls.',
    icon: Sparkles,
  },
  {
    title: 'Private',
    desc: 'Everything runs inside your browser — files never leave your device.',
    icon: Lock,
  },
  {
    title: 'Fast',
    desc: 'Zero upload wait time. Pages open, render, and export locally.',
    icon: Zap,
  },
  {
    title: 'Mobile friendly',
    desc: 'Responsive touch workspace designed for phones, tablets, and PCs.',
    icon: Smartphone,
  },
] as const;

const FAQ_ITEMS = [
  {
    question: 'Are my PDF files uploaded to a server?',
    answer:
      'No. All PDF viewing, text editing, redaction, signing, and exporting happen locally inside your browser memory. Your documents never leave your device.',
  },
  {
    question: 'Do I need an account or subscription?',
    answer:
      'No account or sign-up is needed. Open the page, drop your PDF, make your edits, and download the finished document.',
  },
  {
    question: 'Does redaction or cropping permanently hide sensitive info?',
    answer:
      'Yes. Pages with whiteout/redactions, edited text, or crops are flattened into clean rasterized output on export so hidden underlying text cannot be copied.',
  },
  {
    question: 'Can I add blank pages or check double-sided layouts?',
    answer:
      'Yes. Use the + divider between pages in the sidebar to insert white or black pages, and open 2-Side View in the toolbar to inspect front/back sheets and book spreads.',
  },
  {
    question: 'What PDF size and format limits apply?',
    answer:
      'Standard unencrypted .pdf files up to 100 MB per file (200 MB cumulative when merging, up to 250 pages) are supported cleanly in browser memory.',
  },
] as const;

function RevealOnScroll({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -32px 0px' },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`reveal-section ${isVisible ? 'is-visible' : ''} ${className}`.trim()}
    >
      {children}
    </div>
  );
}

export function UploadDropzone({
  onFileSelected,
  isLoading,
  errorMessage,
  themeMode,
  resolvedTheme,
  onCycleTheme,
  onOpenReport,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(null);

  useEffect(() => {
    const handleScroll = (): void => {
      setIsScrolled(window.scrollY > 8);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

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

  const navLinks = [
    { id: 'tools', label: 'Tools' },
    { id: 'how-it-works', label: 'How it works' },
    { id: 'faq', label: 'FAQ' },
  ] as const;

  const scrollToSection = (sectionId: string): void => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (window.location.hash) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
    }
  };

  useEffect(() => {
    if (window.location.hash) {
      const targetId = window.location.hash.slice(1);
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
      if (targetId) {
        document.getElementById(targetId)?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
      }
    }
  }, []);

  return (
    <div className="min-h-dvh bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Sticky Navbar with subtle shadow on scroll */}
      <header
        className={[
          'sticky top-0 z-30 border-b backdrop-blur-md transition-shadow duration-200',
          isScrolled
            ? 'border-slate-200/90 bg-white/95 shadow-sm dark:border-slate-800 dark:bg-slate-950/95'
            : 'border-transparent bg-indigo-50/70 dark:bg-slate-950/80',
        ].join(' ')}
      >
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={() => scrollToSection('home')}
            className="flex items-center gap-2.5 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <img
              src="./favicon.svg"
              alt="PDF Studio logo"
              className="h-8 w-8 rounded-lg shadow-xs"
            />
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              PDF Studio
            </span>
          </button>

          <div className="flex items-center gap-2 sm:gap-6">
            <nav
              aria-label="Main navigation"
              className="hidden items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300 md:flex"
            >
              {navLinks.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => scrollToSection(item.id)}
                  className="rounded-md px-1 py-0.5 transition hover:text-indigo-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:hover:text-indigo-400"
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <ThemeToggle
              themeMode={themeMode}
              resolvedTheme={resolvedTheme}
              onCycleTheme={onCycleTheme}
            />

            <button
              type="button"
              onClick={onOpenReport}
              title="Report an issue or feedback"
              className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 sm:inline-flex"
            >
              <Flag className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              <span>Report</span>
            </button>

            <button
              type="button"
              onClick={() => setIsMobileNavOpen((prev) => !prev)}
              aria-expanded={isMobileNavOpen}
              aria-label="Toggle navigation menu"
              className="inline-flex rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 md:hidden"
            >
              {isMobileNavOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {isMobileNavOpen && (
          <nav
            aria-label="Mobile navigation"
            className="border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-950 md:hidden"
          >
            <div className="flex flex-col gap-1">
              {navLinks.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setIsMobileNavOpen(false);
                    scrollToSection(item.id);
                  }}
                  className="rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-200 dark:hover:bg-slate-900 dark:hover:text-indigo-400"
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setIsMobileNavOpen(false);
                  onOpenReport();
                }}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-200 dark:hover:bg-slate-900 dark:hover:text-indigo-400"
              >
                <Flag className="h-4 w-4" />
                <span>Report</span>
              </button>
            </div>
          </nav>
        )}
      </header>

      <main>
        {/* Hero Section with Soft Gradient & Curved Wave Divider */}
        <section
          id="home"
          className="relative overflow-hidden bg-gradient-to-b from-indigo-50/90 via-indigo-50/40 to-white px-4 pb-24 pt-12 dark:from-indigo-950/40 dark:via-slate-950 dark:to-slate-950 sm:pb-32 sm:pt-20"
        >
          <div className="relative z-10 mx-auto max-w-3xl text-center">
            <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-5xl lg:text-6xl">
              Free Online PDF Editor
            </h1>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
              Edit text, merge, split, rotate, and sign PDF documents directly in your
              browser.
            </p>

            {/* Large Drag-and-Drop Upload Card */}
            <div className="mx-auto mt-9 max-w-2xl rounded-3xl border border-indigo-100/90 bg-white p-3 shadow-xl shadow-indigo-950/[0.06] dark:border-slate-800 dark:bg-slate-900 dark:shadow-black/40 sm:mt-11 sm:p-4">
              <div
                role="button"
                tabIndex={0}
                aria-label="Choose a PDF file or drop your PDF here"
                aria-busy={isLoading}
                onClick={openFilePicker}
                onKeyDown={handleKeyDown}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={[
                  'group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900 sm:px-12 sm:py-16',
                  isDragging
                    ? 'border-indigo-500 bg-indigo-50/80 dark:border-indigo-400 dark:bg-indigo-500/15'
                    : 'border-indigo-200 bg-slate-50/70 hover:border-indigo-400 hover:bg-indigo-50/35 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-indigo-500 dark:hover:bg-slate-800/50',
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

                <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-indigo-100 bg-indigo-50 text-indigo-600 shadow-xs transition duration-200 group-hover:-translate-y-0.5 group-hover:scale-105 group-hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-400">
                  {isLoading ? (
                    <Loader2 className="h-8 w-8 animate-spin" />
                  ) : (
                    <UploadCloud className="h-8 w-8" />
                  )}
                </div>

                {isLoading ? (
                  <p className="text-base font-semibold text-slate-900 dark:text-white sm:text-lg">
                    Opening and preparing PDF pages...
                  </p>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-2.5 rounded-xl bg-indigo-600 px-7 py-3.5 text-sm font-semibold text-white shadow-md shadow-indigo-600/25 transition duration-200 group-hover:-translate-y-0.5 group-hover:bg-indigo-700 group-hover:shadow-lg sm:text-base">
                      <FileText className="h-4 w-4 sm:h-5 sm:w-5" />
                      Choose file
                    </span>
                    <p className="mt-3.5 text-sm font-medium text-slate-500 dark:text-slate-400">
                      or drop your PDF here
                    </p>
                  </>
                )}
              </div>
            </div>

            <p className="mt-5 inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 sm:text-sm">
              <CheckCircle2
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400"
              />
              <span>Free. No signup. Your files stay on your device.</span>
            </p>

            {errorMessage && (
              <div
                role="alert"
                className="mx-auto mt-5 flex max-w-xl items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-left text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200"
              >
                <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
                <div>
                  <p className="font-semibold text-rose-900 dark:text-rose-100">
                    Could not open PDF
                  </p>
                  <p className="mt-0.5 text-rose-700 dark:text-rose-200/90">
                    {errorMessage}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Smooth Curved Wave Divider */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden leading-none"
          >
            <svg
              viewBox="0 0 1440 96"
              preserveAspectRatio="none"
              className="h-12 w-full fill-white dark:fill-slate-950 sm:h-20"
            >
              <path d="M0,32 C320,96 720,0 1440,56 L1440,96 L0,96 Z" />
            </svg>
          </div>
        </section>

        {/* 1. How It Works (3 Steps) */}
        <section
          id="how-it-works"
          className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24"
        >
          <RevealOnScroll>
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
                How to edit PDF files for free?
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400 sm:text-base">
                Three quick steps from opening your document to downloading the final copy.
              </p>
            </div>

            <div className="grid gap-6 md:grid-cols-3">
              {HOW_IT_WORKS_STEPS.map(({ step, title, desc, icon: Icon }) => (
                <div
                  key={step}
                  className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs transition duration-200 hover:-translate-y-1 hover:border-indigo-200 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500/40"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="text-xs font-bold tracking-widest text-indigo-500/80 dark:text-indigo-400">
                      {step}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                    {desc}
                  </p>
                </div>
              ))}
            </div>
          </RevealOnScroll>
        </section>

        {/* 2. Tools Grid */}
        <section
          id="tools"
          className="border-y border-slate-100 bg-slate-50/70 px-4 py-16 dark:border-slate-900 dark:bg-slate-900/40 sm:px-6 sm:py-24"
        >
          <RevealOnScroll className="mx-auto w-full max-w-6xl">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
                Tools built for everyday PDF work
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400 sm:text-base">
                Open any PDF to access all editing, organizing, and preview tools in one place.
              </p>
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {TOOLS_GRID.map(({ title, desc, icon: Icon }) => (
                <div
                  key={title}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-6 shadow-xs transition duration-200 hover:-translate-y-1 hover:border-indigo-200 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500/40"
                >
                  <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 transition group-hover:bg-indigo-600 group-hover:text-white dark:bg-indigo-500/15 dark:text-indigo-400 dark:group-hover:bg-indigo-500 dark:group-hover:text-white">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    {title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                    {desc}
                  </p>
                </div>
              ))}
            </div>
          </RevealOnScroll>
        </section>

        {/* 3. Features (Free, Private, Fast, Mobile friendly) */}
        <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <RevealOnScroll>
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
                Simple, private, and reliable
              </h2>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES_LIST.map(({ title, desc, icon: Icon }) => (
                <div
                  key={title}
                  className="rounded-2xl border border-slate-200/80 bg-white p-6 transition duration-200 hover:-translate-y-1 hover:border-indigo-200 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500/40"
                >
                  <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white sm:text-base">
                    {title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                    {desc}
                  </p>
                </div>
              ))}
            </div>
          </RevealOnScroll>
        </section>

        {/* 4. FAQ Accordion */}
        <section
          id="faq"
          className="border-t border-slate-100 bg-slate-50/70 px-4 py-16 dark:border-slate-900 dark:bg-slate-900/40 sm:px-6 sm:py-24"
        >
          <RevealOnScroll className="mx-auto w-full max-w-3xl">
            <div className="mb-10 text-center">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
                Frequently asked questions
              </h2>
            </div>

            <div className="space-y-3">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                const panelId = `faq-panel-${idx}`;
                const triggerId = `faq-trigger-${idx}`;

                return (
                  <div
                    key={item.question}
                    className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white transition dark:border-slate-800 dark:bg-slate-900"
                  >
                    <h3>
                      <button
                        id={triggerId}
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() =>
                          setOpenFaqIndex((curr) => (curr === idx ? null : idx))
                        }
                        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-slate-900 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:text-white dark:hover:bg-slate-800/70 sm:px-6 sm:text-base"
                      >
                        <span>{item.question}</span>
                        <ChevronDown
                          aria-hidden="true"
                          className={[
                            'h-4 w-4 shrink-0 text-slate-500 transition-transform duration-200 dark:text-slate-400',
                            isOpen ? 'rotate-180 text-indigo-600 dark:text-indigo-400' : '',
                          ].join(' ')}
                        />
                      </button>
                    </h3>
                    {isOpen && (
                      <div
                        id={panelId}
                        role="region"
                        aria-labelledby={triggerId}
                        className="border-t border-slate-100 px-5 pb-4 pt-3 text-sm leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300 sm:px-6"
                      >
                        {item.answer}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </RevealOnScroll>
        </section>
      </main>
    </div>
  );
}
