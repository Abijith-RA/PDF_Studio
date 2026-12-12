import { useCallback, useEffect, useRef, useState } from 'react';
import {
  InvalidPDFException,
  PasswordException,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { EditorCanvas } from './components/EditorCanvas';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExtractModal } from './components/ExtractModal';
import { SignatureModal } from './components/SignatureModal';
import { ThumbnailSidebar } from './components/ThumbnailSidebar';
import { Toolbar } from './components/Toolbar';
import { UploadDropzone } from './components/UploadDropzone';
import { useHistory } from './hooks/useHistory';
import { useTheme } from './hooks/useTheme';
import type {
  DocumentSnapshot,
  EditedTextItem,
  EditorToolMode,
  ImageStamp,
  NormalizedRect,
  PageState,
  RedactionBox,
  SelectedOverlayRef,
  TextOverlay,
  ToastMessage,
} from './types/pdf';
import {
  exportEditedPdf,
  extractPagesPdf,
  triggerSecureDownload,
} from './utils/pdfExport';
import {
  rotateNormalizedPointCW,
  rotateNormalizedRectCW,
  sanitizeFilename,
  validatePdfFile,
} from './utils/pdfValidation';
import { pdfjsLib } from './utils/pdfWorker';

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

export function App() {
  const { themeMode, resolvedTheme, cycleTheme } = useTheme();
  const [masterBytes, setMasterBytes] = useState<ArrayBuffer | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const loadSeqRef = useRef(0);

  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const {
    state: pages,
    setState: setPages,
    undo,
    redo,
    canUndo,
    canRedo,
    resetHistory,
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

  const destroyCurrentPdfDoc = useCallback(() => {
    const current = pdfDocRef.current;
    if (current) {
      pdfDocRef.current = null;
      void destroyPdfDocument(current);
    }
  }, []);

  useEffect(() => {
    return () => {
      loadSeqRef.current += 1;
      destroyCurrentPdfDoc();
    };
  }, [destroyCurrentPdfDoc]);

  const resetWorkspace = useCallback(() => {
    loadSeqRef.current += 1;
    destroyCurrentPdfDoc();
    setPdfDoc(null);
    setMasterBytes(null);
    resetHistory([]);
    setActivePageIndex(0);
    setSelectedForExtract(new Set());
    setSelectedOverlay(null);
    setToolMode('view');
    setUploadError(null);
    setOutputFilename('edited-document.pdf');
    setIsExtractModalOpen(false);
    setIsSignatureModalOpen(false);
  }, [destroyCurrentPdfDoc, resetHistory]);

  const handleFileSelected = useCallback(
    async (file: File) => {
      setUploadError(null);
      const validation = await validatePdfFile(file);
      if (!validation.valid) {
        setUploadError(validation.error);
        return;
      }

      const seq = ++loadSeqRef.current;
      setIsLoadingFile(true);

      let candidateDoc: PDFDocumentProxy | null = null;

      try {
        const buffer = await file.arrayBuffer();
        if (seq !== loadSeqRef.current) {
          return;
        }

        // Always pass buffer.slice(0) so PDF.js worker never detaches masterBytes
        const loadingTask = pdfjsLib.getDocument({ data: buffer.slice(0) });
        candidateDoc = await loadingTask.promise;

        if (seq !== loadSeqRef.current) {
          void destroyPdfDocument(candidateDoc);
          return;
        }

        if (candidateDoc.numPages < 1) {
          throw new Error('The PDF contains zero pages.');
        }

        const initialPages: PageState[] = [];
        for (let pageNum = 1; pageNum <= candidateDoc.numPages; pageNum += 1) {
          if (seq !== loadSeqRef.current) {
            void destroyPdfDocument(candidateDoc);
            return;
          }
          const thumbnailUrl = await renderPageThumbnail(candidateDoc, pageNum);
          initialPages.push({
            id: crypto.randomUUID(),
            originalIndex: pageNum - 1,
            rotation: 0,
            crop: null,
            texts: [],
            redactions: [],
            editedTexts: [],
            stamps: [],
            thumbnailUrl,
          });
        }

        destroyCurrentPdfDoc();
        pdfDocRef.current = candidateDoc;
        setPdfDoc(candidateDoc);
        setMasterBytes(buffer);
        resetHistory(initialPages);
        setActivePageIndex(0);
        setSelectedForExtract(new Set());
        setSelectedOverlay(null);
        setToolMode('view');
        setZoom(1.1);

        const baseName = file.name.replace(/\.pdf$/i, '');
        setOutputFilename(sanitizeFilename(`${baseName}-edited.pdf`));
        pushToast(
          'success',
          `Loaded ${candidateDoc.numPages} page${candidateDoc.numPages === 1 ? '' : 's'} locally.`,
        );
      } catch (err: unknown) {
        if (candidateDoc) {
          void destroyPdfDocument(candidateDoc);
        }
        if (seq !== loadSeqRef.current) {
          return;
        }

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
    [destroyCurrentPdfDoc, pushToast, resetHistory],
  );

  // Page manipulation helpers
  const safeActivePageIndex =
    pages.length > 0 ? Math.min(activePageIndex, pages.length - 1) : 0;
  const activePage = pages[safeActivePageIndex] ?? null;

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

      if (activePageIndex === index) {
        setActivePageIndex(target);
      } else if (activePageIndex === target) {
        setActivePageIndex(index);
      }

      setSelectedForExtract(new Set());
      setSelectedOverlay(null);
    },
    [activePageIndex, pages.length, setPages],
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
          };
        }),
      );
    },
    [setPages],
  );

  const handleDeletePage = useCallback(
    (index: number) => {
      if (pages.length <= 1) {
        pushToast('info', 'At least one page must remain in the document.');
        return;
      }

      setPages((prev) => prev.filter((_, idx) => idx !== index));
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
    [pages.length, pushToast, setPages],
  );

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

  // Zoom controls
  const handleZoomIn = useCallback(() => {
    setZoom((prev) => Math.min(3, Number((prev + 0.2).toFixed(2))));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((prev) => Math.max(0.3, Number((prev - 0.2).toFixed(2))));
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
      if (!masterBytes) {
        return;
      }

      try {
        const extractedBytes = await extractPagesPdf(masterBytes, pages, indices);
        const baseStem = sanitizeFilename(outputFilename).replace(/\.pdf$/i, '');
        const extractName = `${baseStem}-extracted.pdf`;
        triggerSecureDownload(extractedBytes, extractName);

        if (removeFromCurrent && indices.length < pages.length) {
          const removeSet = new Set(indices);
          const remaining = pages.filter((_, idx) => !removeSet.has(idx));
          setPages(remaining);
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
      } catch (err: unknown) {
        pushToast(
          'error',
          err instanceof Error ? err.message : 'Failed to extract selected pages.',
        );
      }
    },
    [masterBytes, outputFilename, pages, pushToast, setPages],
  );

  const handleExport = useCallback(async () => {
    if (!masterBytes || pages.length === 0) {
      return;
    }

    setIsExporting(true);
    try {
      const safeName = sanitizeFilename(outputFilename);
      setOutputFilename(safeName);
      const exportedBytes = await exportEditedPdf(masterBytes, pages);
      triggerSecureDownload(exportedBytes, safeName);
      pushToast('success', `Clean PDF downloaded as ${safeName}.`);
    } catch (err: unknown) {
      pushToast(
        'error',
        err instanceof Error ? err.message : 'Failed to export PDF.',
      );
    } finally {
      setIsExporting(false);
    }
  }, [masterBytes, outputFilename, pages, pushToast]);

  // Global keyboard shortcuts (Ctrl+Z / Ctrl+Y / Delete)
  useEffect(() => {
    if (!pdfDoc) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const isEditingInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (isEditingInput) {
        return;
      }

      const modKey = event.ctrlKey || event.metaKey;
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
        } else {
          handleResetEditedText(selectedOverlay.id);
          setSelectedOverlay(null);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handleDeleteRedaction,
    handleDeleteStamp,
    handleDeleteTextOverlay,
    handleResetEditedText,
    pdfDoc,
    redo,
    selectedOverlay,
    undo,
  ]);

  return (
    <ErrorBoundary onReset={resetWorkspace}>
      {!pdfDoc || !activePage ? (
        <UploadDropzone
          onFileSelected={(file) => void handleFileSelected(file)}
          isLoading={isLoadingFile}
          errorMessage={uploadError}
          themeMode={themeMode}
          resolvedTheme={resolvedTheme}
          onCycleTheme={cycleTheme}
        />
      ) : (
        <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <Toolbar
            toolMode={toolMode}
            onChangeToolMode={setToolMode}
            zoom={zoom}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onZoomFit={handleZoomFit}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
            onUploadNew={resetWorkspace}
            onOpenSignatureModal={() => setIsSignatureModalOpen(true)}
            onOpenExtractModal={() => setIsExtractModalOpen(true)}
            extractSelectionCount={selectedForExtract.size}
            outputFilename={outputFilename}
            onOutputFilenameChange={setOutputFilename}
            onOutputFilenameBlur={() =>
              setOutputFilename((prev) => sanitizeFilename(prev))
            }
            onExport={() => void handleExport()}
            isExporting={isExporting}
            themeMode={themeMode}
            resolvedTheme={resolvedTheme}
            onCycleTheme={cycleTheme}
          />

          <div className="flex flex-1 overflow-hidden">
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
              onRotatePage={handleRotatePage}
              onDeletePage={handleDeletePage}
              onOpenExtractModal={() => setIsExtractModalOpen(true)}
            />

            <EditorCanvas
              pdfDoc={pdfDoc}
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
              onApplyCropCurrent={handleApplyCropCurrent}
              onApplyCropAll={handleApplyCropAll}
              onResetCrop={handleResetCrop}
              onPageDimensionsChange={handlePageDimensionsChange}
              onViewportWidthChange={handleViewportWidthChange}
            />
          </div>

          {isExtractModalOpen && (
            <ExtractModal
              totalPages={pages.length}
              preselectedIndices={Array.from(selectedForExtract)}
              onClose={() => setIsExtractModalOpen(false)}
              onExtract={handleExtractPages}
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

      {/* Toast Notification Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2"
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
