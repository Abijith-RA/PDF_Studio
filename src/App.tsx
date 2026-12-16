import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  InvalidPDFException,
  PasswordException,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { EditorCanvas } from './components/EditorCanvas';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExportModal } from './components/ExportModal';
import { ExtractModal } from './components/ExtractModal';
import { ReportModal } from './components/ReportModal';
import { SignatureModal } from './components/SignatureModal';
import { ThumbnailSidebar } from './components/ThumbnailSidebar';
import { MobileToolDock, Toolbar } from './components/Toolbar';
import { TwoSidePreview } from './components/TwoSidePreview';
import { UploadDropzone } from './components/UploadDropzone';
import { useHistory } from './hooks/useHistory';
import { useTheme } from './hooks/useTheme';
import type {
  DocumentSnapshot,
  EditedTextItem,
  EditorToolMode,
  FreehandPath,
  HighlightBox,
  ImageStamp,
  NormalizedRect,
  PageState,
  RedactionBox,
  SelectedOverlayRef,
  TextOverlay,
  ToastMessage,
} from './types/pdf';
import {
  createBlankPdfPageBuffer,
  getBlankPageCacheKey,
  resolveBlankPageDimensions,
  type BlankPageColor,
  type BlankPagePreset,
} from './utils/blankPage';
import {
  exportEditedPdf,
  extractPagesPdf,
  shouldFlattenPage,
  triggerSecureDownload,
} from './utils/pdfExport';
import {
  MAX_TOTAL_PAGES,
  MAX_TOTAL_SOURCE_BYTES,
  rotateNormalizedPointCW,
  rotateNormalizedRectCW,
  sanitizeFilename,
  validatePdfFile,
} from './utils/pdfValidation';
import { pdfjsLib } from './utils/pdfWorker';
import {
  classifyRuntimeError,
  classifyValidationError,
  logAppEvent,
} from './utils/remoteLogger';
import {
  acquireTabSessionLock,
  clearTabSession,
  restoreTabSession,
  saveTabMeta,
  saveTabSources,
  sweepClosedTabSessions,
} from './utils/tabSessionStore';

function loadHardenedPdfDocument(buffer: ArrayBuffer): Promise<PDFDocumentProxy> {
  // Always pass buffer.slice(0) so PDF.js worker never detaches the master ArrayBuffer,
  // disable XFA/external worker fetches, and cap embedded image decompression size.
  const loadingTask = pdfjsLib.getDocument({
    data: buffer.slice(0),
    enableXfa: false,
    useWorkerFetch: false,
    maxImageSize: 25_000_000,
  });
  return loadingTask.promise;
}

async function destroyPdfDocument(doc: PDFDocumentProxy): Promise<void> {
  try {
    await doc.cleanup();
  } catch {
    // Ignore cleanup errors when document is already torn down
  }
  try {
    await doc.loadingTask.destroy();
  } catch {
    // Ignore destroy errors when worker/loadingTask is already torn down
  }
}

async function renderPageThumbnail(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const targetWidth = 180;
  const scale = Math.min(0.6, targetWidth / Math.max(1, baseViewport.width));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const renderTask = page.render({ canvas, viewport });
  await renderTask.promise;

  const dataUrl = canvas.toDataURL('image/png');
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
}

function getInitialResponsiveZoom(): number {
  if (typeof window === 'undefined') {
    return 1.1;
  }
  const width = window.innerWidth;
  if (width >= 1024) {
    return 1.1;
  }
  const sidebarOffset = width >= 768 ? 288 : 28;
  const availableWidth = Math.max(260, width - sidebarOffset);
  return Math.min(1.1, Math.max(0.45, Number((availableWidth / 612).toFixed(2))));
}

export function App() {
  const { resolvedTheme, cycleTheme } = useTheme();
  const [sourceBytesMap, setSourceBytesMap] = useState<Record<string, ArrayBuffer>>({});
  const [sourcePdfDocs, setSourcePdfDocs] = useState<Record<string, PDFDocumentProxy>>({});
  const sourcePdfDocsRef = useRef<Record<string, PDFDocumentProxy>>({});
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);
  const tabIdRef = useRef<string | null>(null);
  const hasHydratedSessionRef = useRef(false);

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [isRestoringSession, setIsRestoringSession] = useState(false);
  const [isMergingFile, setIsMergingFile] = useState(false);
  const [isAddingBlankPage, setIsAddingBlankPage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [isTwoSidePreview, setIsTwoSidePreview] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);

  const {
    state: pages,
    setState: setPages,
    undo,
    redo,
    canUndo,
    canRedo,
    resetHistory,
    pruneHistory,
  } = useHistory<DocumentSnapshot>([]);

  const [activePageIndex, setActivePageIndex] = useState(0);
  const [selectedForExtract, setSelectedForExtract] = useState<Set<number>>(
    () => new Set(),
  );
  const [toolMode, setToolMode] = useState<EditorToolMode>('view');
  const [selectedOverlay, setSelectedOverlay] = useState<SelectedOverlayRef>(null);
  const [zoom, setZoom] = useState(1.1);
  const [outputFilename, setOutputFilename] = useState('edited-document.pdf');
  const [isExtractModalOpen, setIsExtractModalOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isSignatureModalOpen, setIsSignatureModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pageDimsRef = useRef({ widthPt: 612, heightPt: 792 });
  const viewportWidthRef = useRef(800);

  const pushToast = useCallback(
    (type: ToastMessage['type'], message: string) => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4000);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const destroyAllPdfDocs = useCallback(() => {
    const docs = Object.values(sourcePdfDocsRef.current);
    sourcePdfDocsRef.current = {};
    for (const doc of docs) {
      void destroyPdfDocument(doc);
    }
  }, []);

  const pruneOrphanedSources = useCallback(
    (nextPages: PageState[]) => {
      const activeIds = new Set(nextPages.map((page) => page.sourceId));
      const docsToDestroy: PDFDocumentProxy[] = [];
      const nextDocsRef: Record<string, PDFDocumentProxy> = {};
      let docsChanged = false;

      for (const [id, doc] of Object.entries(sourcePdfDocsRef.current)) {
        if (activeIds.has(id)) {
          nextDocsRef[id] = doc;
        } else {
          docsToDestroy.push(doc);
          docsChanged = true;
        }
      }

      if (docsChanged) {
        sourcePdfDocsRef.current = nextDocsRef;
        setSourcePdfDocs(nextDocsRef);
        for (const doc of docsToDestroy) {
          void destroyPdfDocument(doc);
        }
      }

      setSourceBytesMap((prev) => {
        let bytesChanged = false;
        const nextBytes: Record<string, ArrayBuffer> = {};
        for (const [id, buf] of Object.entries(prev)) {
          if (activeIds.has(id)) {
            nextBytes[id] = buf;
          } else {
            bytesChanged = true;
          }
        }
        return bytesChanged ? nextBytes : prev;
      });

      if (docsChanged) {
        pruneHistory((snapshot) => {
          const filtered = snapshot.filter((page) =>
            activeIds.has(page.sourceId),
          );
          return filtered.length > 0 ? filtered : null;
        });
      }
    },
    [pruneHistory],
  );

  useEffect(() => {
    return () => {
      loadSeqRef.current += 1;
      destroyAllPdfDocs();
    };
  }, [destroyAllPdfDocs]);

  const resetWorkspace = useCallback(() => {
    loadSeqRef.current += 1;
    destroyAllPdfDocs();
    setSourcePdfDocs({});
    setSourceBytesMap({});
    resetHistory([]);
    setActivePageIndex(0);
    setSelectedForExtract(new Set());
    setSelectedOverlay(null);
    setToolMode('view');
    setUploadError(null);
    setOutputFilename('edited-document.pdf');
    setIsExtractModalOpen(false);
    setIsExportModalOpen(false);
    setIsSignatureModalOpen(false);
    setIsTwoSidePreview(false);
    setIsMobileSidebarOpen(false);
    if (tabIdRef.current) {
      void clearTabSession(tabIdRef.current);
    }
  }, [destroyAllPdfDocs, resetHistory]);

  // Ephemeral tab-only persistence: survive page reload, wipe completely on tab close
  useEffect(() => {
    let cancelled = false;
    const seqAtMount = loadSeqRef.current;
    const lockHandle = acquireTabSessionLock();
    tabIdRef.current = lockHandle.tabId;

    const initTabSession = async (): Promise<void> => {
      try {
        await sweepClosedTabSessions(lockHandle.tabId);
        if (!lockHandle.isReloadCandidate || cancelled) {
          return;
        }

        const restored = await restoreTabSession(lockHandle.tabId);
        if (
          cancelled ||
          seqAtMount !== loadSeqRef.current ||
          !restored ||
          restored.pages.length === 0
        ) {
          return;
        }

        setIsRestoringSession(true);
        const restoredDocs: Record<string, PDFDocumentProxy> = {};

        try {
          for (const [sourceId, buffer] of Object.entries(restored.sources)) {
            const doc = await loadHardenedPdfDocument(buffer);
            restoredDocs[sourceId] = doc;
            if (cancelled || seqAtMount !== loadSeqRef.current) {
              for (const d of Object.values(restoredDocs)) {
                void destroyPdfDocument(d);
              }
              return;
            }
          }

          destroyAllPdfDocs();
          sourcePdfDocsRef.current = restoredDocs;
          setSourcePdfDocs(restoredDocs);
          setSourceBytesMap(restored.sources);
          resetHistory(restored.pages);
          setActivePageIndex(restored.activePageIndex);
          setZoom(restored.zoom);
          setOutputFilename(restored.outputFilename);
        } catch {
          for (const d of Object.values(restoredDocs)) {
            void destroyPdfDocument(d);
          }
          void clearTabSession(lockHandle.tabId);
        } finally {
          if (!cancelled) {
            setIsRestoringSession(false);
          }
        }
      } finally {
        hasHydratedSessionRef.current = true;
      }
    };

    void initTabSession();

    return () => {
      cancelled = true;
      lockHandle.release();
    };
  }, [destroyAllPdfDocs, resetHistory]);

  const loadPdfSource = useCallback(
    async (
      file: File,
      maxAllowedPages: number = MAX_TOTAL_PAGES,
    ): Promise<{
      sourceId: string;
      buffer: ArrayBuffer;
      doc: PDFDocumentProxy;
      newPages: PageState[];
    }> => {
      const buffer = await file.arrayBuffer();
      const candidateDoc = await loadHardenedPdfDocument(buffer);

      try {
        if (candidateDoc.numPages < 1) {
          throw new Error('The PDF contains zero pages.');
        }

        if (candidateDoc.numPages > maxAllowedPages) {
          throw new Error(
            `This operation exceeds the maximum of ${MAX_TOTAL_PAGES} pages in browser memory.`,
          );
        }

        const sourceId = crypto.randomUUID();
        const newPages: PageState[] = [];
        for (let pageNum = 1; pageNum <= candidateDoc.numPages; pageNum += 1) {
          const thumbnailUrl = await renderPageThumbnail(candidateDoc, pageNum);
          newPages.push({
            id: crypto.randomUUID(),
            sourceId,
            originalIndex: pageNum - 1,
            rotation: 0,
            crop: null,
            texts: [],
            redactions: [],
            editedTexts: [],
            stamps: [],
            highlights: [],
            drawings: [],
            thumbnailUrl,
          });
        }

        return { sourceId, buffer, doc: candidateDoc, newPages };
      } catch (err: unknown) {
        void destroyPdfDocument(candidateDoc);
        throw err;
      }
    },
    [],
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      setUploadError(null);
      const validation = await validatePdfFile(file);
      if (!validation.valid) {
        setUploadError(validation.error);
        logAppEvent({
          level: 'warn',
          event: 'pdf_load_error',
          error_code: classifyValidationError(validation.error),
        });
        return;
      }

      const seq = ++loadSeqRef.current;
      setIsLoadingFile(true);

      try {
        const { sourceId, buffer, doc, newPages } = await loadPdfSource(file);

        if (seq !== loadSeqRef.current) {
          void destroyPdfDocument(doc);
          return;
        }

        destroyAllPdfDocs();
        const nextDocs = { [sourceId]: doc };
        sourcePdfDocsRef.current = nextDocs;
        setSourcePdfDocs(nextDocs);
        setSourceBytesMap({ [sourceId]: buffer });
        resetHistory(newPages);
        setActivePageIndex(0);
        setSelectedForExtract(new Set());
        setSelectedOverlay(null);
        setToolMode('view');
        setIsTwoSidePreview(false);
        setIsMobileSidebarOpen(false);
        setIsExportModalOpen(false);
        setZoom(getInitialResponsiveZoom());

        const baseName = file.name.replace(/\.pdf$/i, '');
        setOutputFilename(sanitizeFilename(`${baseName}-edited.pdf`));
        pushToast(
          'success',
          `Loaded ${doc.numPages} page${doc.numPages === 1 ? '' : 's'} locally.`,
        );
        logAppEvent({
          level: 'info',
          event: 'pdf_loaded',
          page_count: doc.numPages,
        });
      } catch (err: unknown) {
        if (seq !== loadSeqRef.current) {
          return;
        }

        logAppEvent({
          level: 'error',
          event: 'pdf_load_error',
          error_code: classifyRuntimeError(err),
        });

        if (
          err instanceof PasswordException ||
          (err instanceof Error && err.name === 'PasswordException')
        ) {
          setUploadError(
            'Encrypted or password-protected PDFs are not supported. Please unlock the PDF first.',
          );
        } else if (
          err instanceof InvalidPDFException ||
          (err instanceof Error && err.name === 'InvalidPDFException')
        ) {
          setUploadError(
            'Corrupted or malformed PDF structure. Unable to parse document.',
          );
        } else {
          setUploadError(
            err instanceof Error
              ? err.message
              : 'Failed to load PDF document in browser memory.',
          );
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoadingFile(false);
        }
      }
    },
    [destroyAllPdfDocs, loadPdfSource, pushToast, resetHistory],
  );

  const handleMergePdfFile = useCallback(
    async (file: File) => {
      const validation = await validatePdfFile(file);
      if (!validation.valid) {
        pushToast('error', validation.error);
        logAppEvent({
          level: 'warn',
          event: 'pdf_merge_error',
          error_code: classifyValidationError(validation.error),
        });
        return;
      }

      const activeSourceIds = new Set(pages.map((page) => page.sourceId));
      let existingBytes = 0;
      for (const sourceId of activeSourceIds) {
        existingBytes += sourceBytesMap[sourceId]?.byteLength ?? 0;
      }
      if (existingBytes + file.size > MAX_TOTAL_SOURCE_BYTES) {
        const msg = 'Combined PDFs exceed the 200 MB browser memory limit.';
        pushToast('error', msg);
        logAppEvent({
          level: 'warn',
          event: 'pdf_merge_error',
          error_code: 'TotalSizeExceeded',
        });
        return;
      }

      const remainingPageBudget = MAX_TOTAL_PAGES - pages.length;
      if (remainingPageBudget <= 0) {
        pushToast('error', `Maximum limit of ${MAX_TOTAL_PAGES} pages reached.`);
        logAppEvent({
          level: 'warn',
          event: 'pdf_merge_error',
          error_code: 'PageLimitExceeded',
        });
        return;
      }

      const seq = loadSeqRef.current;
      setIsMergingFile(true);

      try {
        const { sourceId, buffer, doc, newPages } = await loadPdfSource(
          file,
          remainingPageBudget,
        );
        if (seq !== loadSeqRef.current) {
          void destroyPdfDocument(doc);
          return;
        }

        sourcePdfDocsRef.current = {
          ...sourcePdfDocsRef.current,
          [sourceId]: doc,
        };
        setSourcePdfDocs((prev) => ({ ...prev, [sourceId]: doc }));
        setSourceBytesMap((prev) => ({ ...prev, [sourceId]: buffer }));
        setPages((prev) => [...prev, ...newPages]);

        pushToast(
          'success',
          `Merged ${doc.numPages} page${doc.numPages === 1 ? '' : 's'} from ${file.name}.`,
        );
        logAppEvent({
          level: 'info',
          event: 'pdf_merged',
          page_count: doc.numPages,
        });
      } catch (err: unknown) {
        logAppEvent({
          level: 'error',
          event: 'pdf_merge_error',
          error_code: classifyRuntimeError(err),
        });
        if (
          err instanceof PasswordException ||
          (err instanceof Error && err.name === 'PasswordException')
        ) {
          pushToast('error', 'Cannot merge an encrypted or password-protected PDF.');
        } else {
          pushToast(
            'error',
            err instanceof Error ? err.message : 'Failed to merge PDF file.',
          );
        }
      } finally {
        setIsMergingFile(false);
      }
    },
    [loadPdfSource, pages, pushToast, setPages, sourceBytesMap],
  );

  const handleMergeInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) {
        void handleMergePdfFile(file);
      }
    },
    [handleMergePdfFile],
  );

  // Page manipulation helpers
  const safeActivePageIndex =
    pages.length > 0 ? Math.min(activePageIndex, pages.length - 1) : 0;
  const activePage = pages[safeActivePageIndex] ?? null;
  const activePdfDoc = activePage ? sourcePdfDocs[activePage.sourceId] ?? null : null;

  // Save raw PDF source bytes only when sources change (upload / merge / blank page)
  useEffect(() => {
    const tabId = tabIdRef.current;
    if (
      !hasHydratedSessionRef.current ||
      !tabId ||
      Object.keys(sourceBytesMap).length === 0
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void saveTabSources(tabId, sourceBytesMap);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [sourceBytesMap]);

  // Debounced lightweight metadata save on page/overlay edits (zero lag on phones)
  useEffect(() => {
    const tabId = tabIdRef.current;
    if (
      !hasHydratedSessionRef.current ||
      !tabId ||
      pages.length === 0
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      void saveTabMeta(tabId, {
        pages,
        activePageIndex: safeActivePageIndex,
        zoom,
        outputFilename,
      });
    }, 800);

    return () => window.clearTimeout(timer);
  }, [pages, safeActivePageIndex, zoom, outputFilename]);

  const updateActivePage = useCallback(
    (updater: (page: PageState) => PageState) => {
      setPages((prev) =>
        prev.map((page, idx) =>
          idx === safeActivePageIndex ? updater(page) : page,
        ),
      );
    },
    [safeActivePageIndex, setPages],
  );

  const handleMovePage = useCallback(
    (index: number, direction: 'up' | 'down') => {
      const target = direction === 'up' ? index - 1 : index + 1;
      if (target < 0 || target >= pages.length) {
        return;
      }

      setPages((prev) => {
        const next = [...prev];
        const [moved] = next.splice(index, 1);
        next.splice(target, 0, moved);
        return next;
      });

      if (safeActivePageIndex === index) {
        setActivePageIndex(target);
      } else if (safeActivePageIndex === target) {
        setActivePageIndex(index);
      }

      setSelectedForExtract(new Set());
      setSelectedOverlay(null);
    },
    [pages.length, safeActivePageIndex, setPages],
  );

  const handleReorderPage = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= pages.length ||
        toIndex >= pages.length
      ) {
        return;
      }

      const activeId = activePage?.id ?? null;
      setPages((prev) => {
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return next;
      });

      if (activeId) {
        if (safeActivePageIndex === fromIndex) {
          setActivePageIndex(toIndex);
        } else if (fromIndex < safeActivePageIndex && toIndex >= safeActivePageIndex) {
          setActivePageIndex(safeActivePageIndex - 1);
        } else if (fromIndex > safeActivePageIndex && toIndex <= safeActivePageIndex) {
          setActivePageIndex(safeActivePageIndex + 1);
        }
      }

      setSelectedForExtract(new Set());
      setSelectedOverlay(null);
    },
    [activePage?.id, pages.length, safeActivePageIndex, setPages],
  );

  const handleAddBlankPage = useCallback(
    async (
      color: BlankPageColor,
      preset: BlankPagePreset = 'match',
      insertAfterIndex?: number,
    ) => {
      if (isAddingBlankPage || pages.length === 0) {
        return;
      }

      if (pages.length >= MAX_TOTAL_PAGES) {
        pushToast('error', `Maximum limit of ${MAX_TOTAL_PAGES} pages reached.`);
        return;
      }

      setIsAddingBlankPage(true);
      try {
        const { widthPt, heightPt } = resolveBlankPageDimensions(
          preset,
          pageDimsRef.current,
        );
        const blankSourceId = getBlankPageCacheKey(widthPt, heightPt, color);
        let doc = sourcePdfDocsRef.current[blankSourceId];

        if (!doc) {
          const buffer = await createBlankPdfPageBuffer(widthPt, heightPt, color);
          const activeSourceIds = new Set(pages.map((page) => page.sourceId));
          let existingBytes = 0;
          for (const sourceId of activeSourceIds) {
            existingBytes += sourceBytesMap[sourceId]?.byteLength ?? 0;
          }
          if (existingBytes + buffer.byteLength > MAX_TOTAL_SOURCE_BYTES) {
            pushToast('error', 'Document memory limit reached.');
            return;
          }

          doc = await loadHardenedPdfDocument(buffer);
          sourcePdfDocsRef.current = {
            ...sourcePdfDocsRef.current,
            [blankSourceId]: doc,
          };
          setSourcePdfDocs((prev) => ({ ...prev, [blankSourceId]: doc }));
          setSourceBytesMap((prev) => ({ ...prev, [blankSourceId]: buffer }));
        }

        const thumbnailUrl = await renderPageThumbnail(doc, 1);
        const newPage: PageState = {
          id: crypto.randomUUID(),
          sourceId: blankSourceId,
          originalIndex: 0,
          rotation: 0,
          crop: null,
          texts: [],
          redactions: [],
          editedTexts: [],
          stamps: [],
          highlights: [],
          drawings: [],
          thumbnailUrl,
        };

        const targetInsertIdx = Math.min(
          pages.length,
          Math.max(0, (insertAfterIndex ?? safeActivePageIndex) + 1),
        );

        setPages((prev) => {
          const next = [...prev];
          next.splice(targetInsertIdx, 0, newPage);
          return next;
        });
        setActivePageIndex(targetInsertIdx);
        setSelectedOverlay(null);
        pushToast(
          'success',
          color === 'black'
            ? `Inserted black page at Page ${targetInsertIdx + 1}.`
            : `Inserted blank page at Page ${targetInsertIdx + 1}.`,
        );
      } catch {
        pushToast('error', 'Could not create blank page.');
      } finally {
        setIsAddingBlankPage(false);
      }
    },
    [
      isAddingBlankPage,
      pages,
      pushToast,
      safeActivePageIndex,
      setPages,
      sourceBytesMap,
    ],
  );

  const handleDuplicatePage = useCallback(
    (index: number) => {
      const targetPage = pages[index];
      if (!targetPage) {
        return;
      }

      const cloned: PageState = {
        ...targetPage,
        id: crypto.randomUUID(),
        crop: targetPage.crop ? { ...targetPage.crop } : null,
        texts: targetPage.texts.map((t) => ({ ...t, id: crypto.randomUUID() })),
        redactions: targetPage.redactions.map((r) => ({
          ...r,
          id: crypto.randomUUID(),
          rect: { ...r.rect },
        })),
        editedTexts: targetPage.editedTexts.map((et) => ({
          ...et,
          originalRect: { ...et.originalRect },
        })),
        stamps: targetPage.stamps.map((s) => ({
          ...s,
          id: crypto.randomUUID(),
          rect: { ...s.rect },
        })),
        highlights: targetPage.highlights.map((h) => ({
          ...h,
          id: crypto.randomUUID(),
          rect: { ...h.rect },
        })),
        drawings: targetPage.drawings.map((d) => ({
          ...d,
          id: crypto.randomUUID(),
          points: d.points.map((pt) => ({ ...pt })),
        })),
      };

      setPages((prev) => {
        const next = [...prev];
        next.splice(index + 1, 0, cloned);
        return next;
      });
      setActivePageIndex(index + 1);
      setSelectedOverlay(null);
      pushToast('info', `Duplicated page ${index + 1}.`);
    },
    [pages, pushToast, setPages],
  );

  const handleRotatePage = useCallback(
    (index: number) => {
      setPages((prev) =>
        prev.map((page, idx) => {
          if (idx !== index) {
            return page;
          }
          const nextRotation = ((page.rotation + 90) % 360) as 0 | 90 | 180 | 270;
          return {
            ...page,
            rotation: nextRotation,
            crop: page.crop ? rotateNormalizedRectCW(page.crop) : null,
            texts: page.texts.map((t) => {
              const rotated = rotateNormalizedPointCW(t.xRatio, t.yRatio);
              return { ...t, xRatio: rotated.xRatio, yRatio: rotated.yRatio };
            }),
            redactions: page.redactions.map((r) => ({
              ...r,
              rect: rotateNormalizedRectCW(r.rect),
            })),
            editedTexts: page.editedTexts.map((et) => {
              const rotatedOrigin = rotateNormalizedPointCW(et.xRatio, et.yRatio);
              return {
                ...et,
                originalRect: rotateNormalizedRectCW(et.originalRect),
                xRatio: rotatedOrigin.xRatio,
                yRatio: rotatedOrigin.yRatio,
              };
            }),
            stamps: page.stamps.map((stamp) => ({
              ...stamp,
              rect: rotateNormalizedRectCW(stamp.rect),
            })),
            highlights: page.highlights.map((hl) => ({
              ...hl,
              rect: rotateNormalizedRectCW(hl.rect),
            })),
            drawings: page.drawings.map((drawing) => ({
              ...drawing,
              points: drawing.points.map((pt) =>
                rotateNormalizedPointCW(pt.xRatio, pt.yRatio),
              ),
            })),
          };
        }),
      );
    },
    [setPages],
  );

  const handleDeletePage = useCallback(
    (index: number) => {
      if (pages.length <= 1) {
        resetWorkspace();
        pushToast('info', 'Last page deleted — document closed.');
        return;
      }

      const remaining = pages.filter((_, idx) => idx !== index);
      setPages(remaining);
      pruneOrphanedSources(remaining);
      setActivePageIndex((curr) => {
        if (curr > index) {
          return curr - 1;
        }
        if (curr >= pages.length - 1) {
          return Math.max(0, pages.length - 2);
        }
        return curr;
      });
      setSelectedForExtract(new Set());
      setSelectedOverlay(null);
      pushToast('info', `Removed page ${index + 1}.`);
    },
    [pages, pruneOrphanedSources, pushToast, resetWorkspace, setPages],
  );

  const handleDeleteSelectedPages = useCallback(() => {
    if (selectedForExtract.size === 0) {
      return;
    }

    if (selectedForExtract.size >= pages.length) {
      resetWorkspace();
      pushToast('info', 'All pages deleted — document closed.');
      return;
    }

    const removedCount = selectedForExtract.size;
    const remaining = pages.filter((_, idx) => !selectedForExtract.has(idx));
    setPages(remaining);
    pruneOrphanedSources(remaining);
    setActivePageIndex((curr) => {
      const remainingBefore = Array.from({ length: curr }, (_, idx) => idx).filter(
        (idx) => !selectedForExtract.has(idx),
      ).length;
      const remainingTotal = pages.length - removedCount;
      return Math.min(Math.max(0, remainingTotal - 1), remainingBefore);
    });
    setSelectedForExtract(new Set());
    setSelectedOverlay(null);
    pushToast(
      'info',
      `Removed ${removedCount} page${removedCount === 1 ? '' : 's'}.`,
    );
  }, [
    pages,
    pruneOrphanedSources,
    pushToast,
    resetWorkspace,
    selectedForExtract,
    setPages,
  ]);

  const handleToggleExtractSelect = useCallback((index: number) => {
    setSelectedForExtract((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }, []);

  // Overlay & Crop actions
  const handleAddTextOverlay = useCallback(
    (overlay: TextOverlay) => {
      updateActivePage((page) => ({
        ...page,
        texts: [...page.texts, overlay],
      }));
    },
    [updateActivePage],
  );

  const handleUpdateTextOverlay = useCallback(
    (id: string, patch: Partial<TextOverlay>) => {
      updateActivePage((page) => ({
        ...page,
        texts: page.texts.map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      }));
    },
    [updateActivePage],
  );

  const handleDeleteTextOverlay = useCallback(
    (id: string) => {
      updateActivePage((page) => ({
        ...page,
        texts: page.texts.filter((item) => item.id !== id),
      }));
      setSelectedOverlay((curr) =>
        curr?.kind === 'text' && curr.id === id ? null : curr,
      );
    },
    [updateActivePage],
  );

  const handleAddRedaction = useCallback(
    (box: RedactionBox) => {
      updateActivePage((page) => ({
        ...page,
        redactions: [...page.redactions, box],
      }));
    },
    [updateActivePage],
  );

  const handleUpdateRedaction = useCallback(
    (id: string, patch: Partial<RedactionBox>) => {
      updateActivePage((page) => ({
        ...page,
        redactions: page.redactions.map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      }));
    },
    [updateActivePage],
  );

  const handleDeleteRedaction = useCallback(
    (id: string) => {
      updateActivePage((page) => ({
        ...page,
        redactions: page.redactions.filter((item) => item.id !== id),
      }));
      setSelectedOverlay((curr) =>
        curr?.kind === 'redact' && curr.id === id ? null : curr,
      );
    },
    [updateActivePage],
  );

  const handleUpsertEditedText = useCallback(
    (item: EditedTextItem) => {
      updateActivePage((page) => {
        const exists = page.editedTexts.some((et) => et.id === item.id);
        return {
          ...page,
          editedTexts: exists
            ? page.editedTexts.map((et) => (et.id === item.id ? item : et))
            : [...page.editedTexts, item],
        };
      });
    },
    [updateActivePage],
  );

  const handleResetEditedText = useCallback(
    (id: string) => {
      updateActivePage((page) => ({
        ...page,
        editedTexts: page.editedTexts.filter((et) => et.id !== id),
      }));
    },
    [updateActivePage],
  );

  const handlePlaceStamp = useCallback(
    (payload: { kind: 'signature' | 'image'; dataUrl: string; aspectRatio: number }) => {
      const pageRatio =
        pageDimsRef.current.widthPt / Math.max(1, pageDimsRef.current.heightPt);
      const wRatio = Math.min(0.45, Math.max(0.18, 0.28));
      const hRatio = Math.min(
        0.45,
        Math.max(0.05, (wRatio * pageRatio) / Math.max(0.1, payload.aspectRatio)),
      );
      const stamp: ImageStamp = {
        id: crypto.randomUUID(),
        kind: payload.kind,
        dataUrl: payload.dataUrl,
        aspectRatio: payload.aspectRatio,
        rect: {
          xRatio: Math.max(0.05, (1 - wRatio) / 2),
          yRatio: Math.max(0.05, (1 - hRatio) / 2),
          wRatio,
          hRatio,
        },
      };
      updateActivePage((page) => ({
        ...page,
        stamps: [...page.stamps, stamp],
      }));
      setToolMode('view');
      setSelectedOverlay({ kind: 'stamp', id: stamp.id });
    },
    [updateActivePage],
  );

  const handleUpdateStamp = useCallback(
    (id: string, patch: Partial<ImageStamp>) => {
      updateActivePage((page) => ({
        ...page,
        stamps: page.stamps.map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      }));
    },
    [updateActivePage],
  );

  const handleDeleteStamp = useCallback(
    (id: string) => {
      updateActivePage((page) => ({
        ...page,
        stamps: page.stamps.filter((item) => item.id !== id),
      }));
      setSelectedOverlay((curr) =>
        curr?.kind === 'stamp' && curr.id === id ? null : curr,
      );
    },
    [updateActivePage],
  );

  const handleApplyCropCurrent = useCallback(
    (crop: NormalizedRect) => {
      updateActivePage((page) => ({ ...page, crop }));
      setToolMode('view');
      pushToast('success', `Crop applied to page ${safeActivePageIndex + 1}.`);
    },
    [safeActivePageIndex, pushToast, updateActivePage],
  );

  const handleApplyCropAll = useCallback(
    (crop: NormalizedRect) => {
      setPages((prev) => prev.map((page) => ({ ...page, crop })));
      setToolMode('view');
      pushToast('success', `Crop applied to all ${pages.length} pages.`);
    },
    [pages.length, pushToast, setPages],
  );

  const handleResetCrop = useCallback(() => {
    updateActivePage((page) => ({ ...page, crop: null }));
    setToolMode('view');
    pushToast('info', `Crop reset on page ${safeActivePageIndex + 1}.`);
  }, [safeActivePageIndex, pushToast, updateActivePage]);

  const handleAddHighlight = useCallback(
    (box: HighlightBox) => {
      updateActivePage((page) => ({
        ...page,
        highlights: [...page.highlights, box],
      }));
    },
    [updateActivePage],
  );

  const handleAddHighlights = useCallback(
    (boxes: HighlightBox[]) => {
      if (boxes.length === 0) {
        return;
      }
      updateActivePage((page) => ({
        ...page,
        highlights: [...page.highlights, ...boxes],
      }));
    },
    [updateActivePage],
  );

  const handleUpdateHighlight = useCallback(
    (id: string, patch: Partial<HighlightBox>) => {
      updateActivePage((page) => ({
        ...page,
        highlights: page.highlights.map((item) =>
          item.id === id ? { ...item, ...patch } : item,
        ),
      }));
    },
    [updateActivePage],
  );

  const handleDeleteHighlight = useCallback(
    (id: string) => {
      updateActivePage((page) => ({
        ...page,
        highlights: page.highlights.filter((item) => item.id !== id),
      }));
      setSelectedOverlay((curr) =>
        curr?.kind === 'highlight' && curr.id === id ? null : curr,
      );
    },
    [updateActivePage],
  );

  const handleAddDrawing = useCallback(
    (path: FreehandPath) => {
      updateActivePage((page) => ({
        ...page,
        drawings: [...page.drawings, path],
      }));
    },
    [updateActivePage],
  );

  const handleDeleteDrawing = useCallback(
    (id: string) => {
      updateActivePage((page) => ({
        ...page,
        drawings: page.drawings.filter((item) => item.id !== id),
      }));
      setSelectedOverlay((curr) =>
        curr?.kind === 'draw' && curr.id === id ? null : curr,
      );
    },
    [updateActivePage],
  );

  // Zoom controls
  const handleZoomIn = useCallback(() => {
    setZoom((prev) => Math.min(3, Number((prev + 0.2).toFixed(2))));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((prev) => Math.max(0.3, Number((prev - 0.2).toFixed(2))));
  }, []);

  const handleZoomDelta = useCallback((delta: number) => {
    setZoom((prev) =>
      Math.min(3, Math.max(0.3, Number((prev + delta).toFixed(2)))),
    );
  }, []);

  const handleZoomFit = useCallback(() => {
    const availWidth = Math.max(240, viewportWidthRef.current - 80);
    const fitScale = availWidth / Math.max(1, pageDimsRef.current.widthPt);
    setZoom(Math.min(2.5, Math.max(0.3, Number(fitScale.toFixed(2)))));
  }, []);

  const handlePageDimensionsChange = useCallback(
    (widthPt: number, heightPt: number) => {
      pageDimsRef.current = { widthPt, heightPt };
    },
    [],
  );

  const handleViewportWidthChange = useCallback((widthPx: number) => {
    viewportWidthRef.current = widthPx;
  }, []);

  // Extract / Cut and Export
  const handleExtractPages = useCallback(
    async (indices: number[], removeFromCurrent: boolean) => {
      if (Object.keys(sourceBytesMap).length === 0) {
        return;
      }

      try {
        const extractedBytes = await extractPagesPdf(
          sourceBytesMap,
          pages,
          indices,
          sourcePdfDocs,
        );
        const baseStem = sanitizeFilename(outputFilename).replace(/\.pdf$/i, '');
        const extractName = `${baseStem}-extracted.pdf`;
        triggerSecureDownload(extractedBytes, extractName);

        if (removeFromCurrent && indices.length < pages.length) {
          const removeSet = new Set(indices);
          const remaining = pages.filter((_, idx) => !removeSet.has(idx));
          setPages(remaining);
          pruneOrphanedSources(remaining);
          setActivePageIndex((curr) => Math.min(curr, Math.max(0, remaining.length - 1)));
          setSelectedForExtract(new Set());
          setSelectedOverlay(null);
          pushToast(
            'success',
            `Cut ${indices.length} page${indices.length === 1 ? '' : 's'} to ${extractName}.`,
          );
        } else {
          pushToast(
            'success',
            `Extracted ${indices.length} page${indices.length === 1 ? '' : 's'} to ${extractName}.`,
          );
        }
        logAppEvent({
          level: 'info',
          event: 'pdf_extracted',
          page_count: indices.length,
        });
      } catch (err: unknown) {
        logAppEvent({
          level: 'error',
          event: 'pdf_extract_error',
          error_code: classifyRuntimeError(err, 'ExtractFailed'),
        });
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Failed to extract selected pages.',
        );
      }
    },
    [
      outputFilename,
      pages,
      pruneOrphanedSources,
      pushToast,
      setPages,
      sourceBytesMap,
      sourcePdfDocs,
    ],
  );

  const handleExport = useCallback(
    async (targetFilename?: string) => {
      if (Object.keys(sourceBytesMap).length === 0 || pages.length === 0) {
        return;
      }

      setIsExporting(true);
      try {
        const safeName = sanitizeFilename(targetFilename ?? outputFilename);
        setOutputFilename(safeName);
        const exportedBytes = await exportEditedPdf(
          sourceBytesMap,
          pages,
          sourcePdfDocs,
        );
        const hasFlattenedPages = pages.some((page) => shouldFlattenPage(page));
        triggerSecureDownload(exportedBytes, safeName);
        setIsExportModalOpen(false);
        pushToast(
          'success',
          hasFlattenedPages
            ? `Exported ${safeName} (modified pages flattened securely).`
            : `Clean PDF downloaded as ${safeName}.`,
        );
        logAppEvent({
          level: 'info',
          event: 'pdf_exported',
          page_count: pages.length,
        });
      } catch (err: unknown) {
        logAppEvent({
          level: 'error',
          event: 'pdf_export_error',
          page_count: pages.length,
          error_code: classifyRuntimeError(err, 'ExportFailed'),
        });
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Failed to export PDF.',
        );
      } finally {
        setIsExporting(false);
      }
    },
    [outputFilename, pages, pushToast, sourceBytesMap, sourcePdfDocs],
  );

  // Global keyboard shortcuts (Ctrl+Z / Ctrl+Y / Ctrl+S / Escape / Delete)
  useEffect(() => {
    if (!activePdfDoc) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        if (isExportModalOpen && !isExporting) {
          setIsExportModalOpen(false);
          return;
        }
        if (isExtractModalOpen) {
          setIsExtractModalOpen(false);
          return;
        }
        if (isSignatureModalOpen) {
          setIsSignatureModalOpen(false);
          return;
        }
        if (isReportModalOpen) {
          setIsReportModalOpen(false);
          return;
        }
        if (selectedOverlay !== null) {
          setSelectedOverlay(null);
          return;
        }
        if (toolMode !== 'view') {
          setToolMode('view');
        }
        return;
      }

      const target = event.target as HTMLElement | null;
      const isEditingInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (isEditingInput) {
        return;
      }

      const modKey = event.ctrlKey || event.metaKey;
      if (modKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        setIsExportModalOpen(true);
        return;
      }

      if (modKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if (modKey && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }

      if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        selectedOverlay
      ) {
        event.preventDefault();
        if (selectedOverlay.kind === 'text') {
          handleDeleteTextOverlay(selectedOverlay.id);
        } else if (selectedOverlay.kind === 'redact') {
          handleDeleteRedaction(selectedOverlay.id);
        } else if (selectedOverlay.kind === 'stamp') {
          handleDeleteStamp(selectedOverlay.id);
        } else if (selectedOverlay.kind === 'highlight') {
          handleDeleteHighlight(selectedOverlay.id);
        } else if (selectedOverlay.kind === 'draw') {
          handleDeleteDrawing(selectedOverlay.id);
        } else {
          handleResetEditedText(selectedOverlay.id);
          setSelectedOverlay(null);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activePdfDoc,
    handleDeleteDrawing,
    handleDeleteHighlight,
    handleDeleteRedaction,
    handleDeleteStamp,
    handleDeleteTextOverlay,
    handleResetEditedText,
    isExportModalOpen,
    isExporting,
    isExtractModalOpen,
    isReportModalOpen,
    isSignatureModalOpen,
    redo,
    selectedOverlay,
    toolMode,
    undo,
  ]);

  return (
    <ErrorBoundary onReset={resetWorkspace}>
      <input
        ref={mergeInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleMergeInputChange}
        className="hidden"
      />

      {!activePdfDoc || !activePage ? (
        <UploadDropzone
          onFileSelected={(file) => void handleFileSelected(file)}
          isLoading={isLoadingFile || isRestoringSession}
          errorMessage={uploadError}
          resolvedTheme={resolvedTheme}
          onCycleTheme={cycleTheme}
          onOpenReport={() => setIsReportModalOpen(true)}
        />
      ) : (
        <div className="flex h-dvh flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <Toolbar
            toolMode={toolMode}
            onChangeToolMode={(nextMode) => {
              setToolMode(nextMode);
              setIsTwoSidePreview(false);
            }}
            zoom={zoom}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onZoomFit={handleZoomFit}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
            onUploadNew={resetWorkspace}
            onMergePdf={() => mergeInputRef.current?.click()}
            isMerging={isMergingFile}
            onOpenSignatureModal={() => setIsSignatureModalOpen(true)}
            onOpenExtractModal={() => setIsExtractModalOpen(true)}
            extractSelectionCount={selectedForExtract.size}
            onExport={() => setIsExportModalOpen(true)}
            isExporting={isExporting}
            pageCount={pages.length}
            activePageNumber={safeActivePageIndex + 1}
            onPrevPage={() => {
              setActivePageIndex((curr) => Math.max(0, curr - 1));
              setSelectedOverlay(null);
            }}
            onNextPage={() => {
              setActivePageIndex((curr) =>
                Math.min(Math.max(0, pages.length - 1), curr + 1),
              );
              setSelectedOverlay(null);
            }}
            onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
            isTwoSidePreview={isTwoSidePreview}
            onToggleTwoSidePreview={() => {
              setIsTwoSidePreview((prev) => !prev);
              setSelectedOverlay(null);
            }}
            resolvedTheme={resolvedTheme}
            onCycleTheme={cycleTheme}
          />

          <div className="relative flex flex-1 overflow-hidden">
            <ThumbnailSidebar
              pages={pages}
              activePageIndex={safeActivePageIndex}
              selectedForExtract={selectedForExtract}
              onSelectPage={(idx) => {
                setActivePageIndex(idx);
                setSelectedOverlay(null);
              }}
              onToggleExtractSelect={handleToggleExtractSelect}
              onMovePage={handleMovePage}
              onReorderPage={handleReorderPage}
              onDuplicatePage={handleDuplicatePage}
              onRotatePage={handleRotatePage}
              onDeletePage={handleDeletePage}
              onDeleteSelectedPages={handleDeleteSelectedPages}
              onOpenExtractModal={() => setIsExtractModalOpen(true)}
              onRequestMergePdf={() => mergeInputRef.current?.click()}
              isMerging={isMergingFile}
              onAddBlankPage={(color, preset, insertAfterIndex) =>
                void handleAddBlankPage(color, preset, insertAfterIndex)
              }
              isAddingBlankPage={isAddingBlankPage}
              isMobileOpen={isMobileSidebarOpen}
              onCloseMobile={() => setIsMobileSidebarOpen(false)}
            />

            {isTwoSidePreview ? (
              <TwoSidePreview
                pages={pages}
                sourcePdfDocs={sourcePdfDocs}
                activePageIndex={safeActivePageIndex}
                onSelectPageToEdit={(pageIdx) => {
                  setActivePageIndex(pageIdx);
                  setIsTwoSidePreview(false);
                  setSelectedOverlay(null);
                }}
                onAddBlankPageAfter={(afterIdx, color) =>
                  void handleAddBlankPage(color, 'match', afterIdx)
                }
                isAddingBlankPage={isAddingBlankPage}
                onClosePreview={() => setIsTwoSidePreview(false)}
              />
            ) : (
              <EditorCanvas
                pdfDoc={activePdfDoc}
                pageState={activePage}
                zoom={zoom}
                toolMode={toolMode}
                onChangeToolMode={setToolMode}
                selectedOverlay={selectedOverlay}
                onSelectOverlay={setSelectedOverlay}
                onAddTextOverlay={handleAddTextOverlay}
                onUpdateTextOverlay={handleUpdateTextOverlay}
                onDeleteTextOverlay={handleDeleteTextOverlay}
                onAddRedaction={handleAddRedaction}
                onUpdateRedaction={handleUpdateRedaction}
                onDeleteRedaction={handleDeleteRedaction}
                onUpsertEditedText={handleUpsertEditedText}
                onResetEditedText={handleResetEditedText}
                onUpdateStamp={handleUpdateStamp}
                onDeleteStamp={handleDeleteStamp}
                onAddHighlight={handleAddHighlight}
                onAddHighlights={handleAddHighlights}
                onUpdateHighlight={handleUpdateHighlight}
                onDeleteHighlight={handleDeleteHighlight}
                onAddDrawing={handleAddDrawing}
                onDeleteDrawing={handleDeleteDrawing}
                onZoomDelta={handleZoomDelta}
                onApplyCropCurrent={handleApplyCropCurrent}
                onApplyCropAll={handleApplyCropAll}
                onResetCrop={handleResetCrop}
                onPageDimensionsChange={handlePageDimensionsChange}
                onViewportWidthChange={handleViewportWidthChange}
                onBatchUpdatePage={updateActivePage}
              />
            )}
          </div>

          <MobileToolDock
            toolMode={toolMode}
            isTwoSidePreview={isTwoSidePreview}
            onChangeToolMode={(nextMode) => {
              setToolMode(nextMode);
              setIsTwoSidePreview(false);
            }}
            onOpenSignatureModal={() => setIsSignatureModalOpen(true)}
            onToggleTwoSidePreview={() => {
              setIsTwoSidePreview((prev) => !prev);
              setSelectedOverlay(null);
            }}
          />

          {isExtractModalOpen && (
            <ExtractModal
              totalPages={pages.length}
              preselectedIndices={Array.from(selectedForExtract)}
              onClose={() => setIsExtractModalOpen(false)}
              onExtract={handleExtractPages}
            />
          )}

          {isExportModalOpen && (
            <ExportModal
              initialFilename={outputFilename}
              pageCount={pages.length}
              hasFlattenedPages={pages.some((page) => shouldFlattenPage(page))}
              isExporting={isExporting}
              onClose={() => setIsExportModalOpen(false)}
              onConfirmExport={handleExport}
            />
          )}

          {isSignatureModalOpen && (
            <SignatureModal
              onClose={() => setIsSignatureModalOpen(false)}
              onPlaceStamp={handlePlaceStamp}
            />
          )}
        </div>
      )}

      {isReportModalOpen && (
        <ReportModal
          pageContext={activePdfDoc && activePage ? 'editor' : 'landing'}
          onClose={() => setIsReportModalOpen(false)}
          onSubmitted={() =>
            pushToast('success', 'Thank you! Your report was submitted.')
          }
        />
      )}

      {/* Toast Notification Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-16 left-3 right-3 z-50 flex flex-col gap-2 md:top-auto md:bottom-4 md:left-auto md:right-4 md:max-w-sm"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={[
                'flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg backdrop-blur',
                toast.type === 'success'
                  ? 'border-emerald-200 bg-white/95 text-emerald-900 dark:border-emerald-500/40 dark:bg-slate-900/95 dark:text-emerald-200'
                  : toast.type === 'error'
                    ? 'border-rose-200 bg-white/95 text-rose-900 dark:border-rose-500/40 dark:bg-slate-900/95 dark:text-rose-200'
                    : 'border-blue-200 bg-white/95 text-slate-800 dark:border-blue-500/40 dark:bg-slate-900/95 dark:text-blue-200',
              ].join(' ')}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : toast.type === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              ) : (
                <Info className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
              )}
              <span className="flex-1">{toast.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ErrorBoundary>
  );
}

export default App;
