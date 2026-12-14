import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  LineCapStyle,
  PDFDocument,
  StandardFonts,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import type { NormalizedRect, PageState } from '../types/pdf';
import { sanitizeFilename, sanitizeWinAnsiText } from './pdfValidation';

interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function normalizeRotationAngle(angle: number): 0 | 90 | 180 | 270 {
  const normalized = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized;
  }
  return 0;
}

function parseHexColor(hex: string): ReturnType<typeof rgb> {
  const sanitized = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(sanitized)) {
    const r = Number.parseInt(sanitized.slice(0, 2), 16) / 255;
    const g = Number.parseInt(sanitized.slice(2, 4), 16) / 255;
    const b = Number.parseInt(sanitized.slice(4, 6), 16) / 255;
    return rgb(r, g, b);
  }
  if (/^[0-9a-fA-F]{3}$/.test(sanitized)) {
    const r = Number.parseInt(sanitized[0] + sanitized[0], 16) / 255;
    const g = Number.parseInt(sanitized[1] + sanitized[1], 16) / 255;
    const b = Number.parseInt(sanitized[2] + sanitized[2], 16) / 255;
    return rgb(r, g, b);
  }
  return rgb(0, 0, 0);
}

/**
 * Converts a normalized point (nx, ny) in the visual displayed top-left coordinate
 * system (at `totalRotation`) into unrotated PDF user-space coordinates over `box`.
 */
function screenNormToPdfPoint(
  nx: number,
  ny: number,
  box: PdfBox,
  totalRotation: 0 | 90 | 180 | 270,
): { x: number; y: number } {
  switch (totalRotation) {
    case 0:
      return {
        x: box.x + nx * box.width,
        y: box.y + (1 - ny) * box.height,
      };
    case 90:
      return {
        x: box.x + ny * box.width,
        y: box.y + nx * box.height,
      };
    case 180:
      return {
        x: box.x + (1 - nx) * box.width,
        y: box.y + ny * box.height,
      };
    case 270:
      return {
        x: box.x + (1 - ny) * box.width,
        y: box.y + (1 - nx) * box.height,
      };
  }
}

/**
 * Converts a normalized top-left rectangle in visual screen space into an
 * axis-aligned PDF point rectangle in unrotated PDF user space.
 */
function screenNormRectToPdfRect(
  rect: NormalizedRect,
  box: PdfBox,
  totalRotation: 0 | 90 | 180 | 270,
): PdfBox {
  const p1 = screenNormToPdfPoint(rect.xRatio, rect.yRatio, box, totalRotation);
  const p2 = screenNormToPdfPoint(
    rect.xRatio + rect.wRatio,
    rect.yRatio + rect.hRatio,
    box,
    totalRotation,
  );

  const minX = Math.min(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxX = Math.max(p1.x, p2.x);
  const maxY = Math.max(p1.y, p2.y);

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function getDisplayedPageDimensions(
  box: PdfBox,
  totalRotation: 0 | 90 | 180 | 270,
): { width: number; height: number } {
  if (totalRotation === 90 || totalRotation === 270) {
    return { width: box.height, height: box.width };
  }
  return { width: box.width, height: box.height };
}

const PATCH_BLEED_PT = 1.5;

function drawNormalizedText(
  copiedPage: PDFPage,
  rawText: string,
  xRatio: number,
  yRatio: number,
  fontSizePt: number,
  colorHex: string,
  isBold: boolean,
  regularFont: PDFFont,
  boldFont: PDFFont,
  baseBox: PdfBox,
  displayHeightPt: number,
  totalRotation: 0 | 90 | 180 | 270,
): void {
  const safeText = sanitizeWinAnsiText(rawText);
  if (!safeText.trim()) {
    return;
  }

  const font = isBold ? boldFont : regularFont;
  const fontSize = Math.max(6, Math.min(144, fontSizePt));
  const baselineOffsetNorm = (fontSize * 0.85) / Math.max(1, displayHeightPt);
  const lines = safeText.split('\n');
  const lineHeightNorm = (fontSize * 1.2) / Math.max(1, displayHeightPt);

  lines.forEach((line, lineIndex) => {
    if (!line) {
      return;
    }
    const ny = Math.min(
      1,
      Math.max(0, yRatio + baselineOffsetNorm + lineIndex * lineHeightNorm),
    );
    const origin = screenNormToPdfPoint(xRatio, ny, baseBox, totalRotation);

    copiedPage.drawText(line, {
      x: origin.x,
      y: origin.y,
      size: fontSize,
      font,
      color: parseHexColor(colorHex),
      rotate: degrees(totalRotation),
    });
  });
}

const PNG_MAGIC_HEADER = [0x89, 0x50, 0x4e, 0x47] as const;

function decodePngDataUrl(dataUrl: string): Uint8Array {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) {
    throw new Error('Invalid PNG stamp data URL.');
  }

  const base64 = dataUrl.slice(prefix.length);
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('Malformed base64 image data.');
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  const validPng =
    bytes.length >= PNG_MAGIC_HEADER.length &&
    PNG_MAGIC_HEADER.every((b, idx) => bytes[idx] === b);
  if (!validPng) {
    throw new Error('Image payload is not a valid PNG.');
  }

  return bytes;
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode stamp image for flattening.'));
    img.src = dataUrl;
  });
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('Failed to encode flattened page image.'));
          return;
        }
        void blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      }, 'image/png');
      return;
    }

    try {
      resolve(decodePngDataUrl(canvas.toDataURL('image/png')));
    } catch (err) {
      reject(err);
    }
  });
}

async function appendFlattenedRedactedPage(
  outDoc: PDFDocument,
  pdfDoc: PDFDocumentProxy,
  pageState: PageState,
): Promise<void> {
  const pdfPage = await pdfDoc.getPage(pageState.originalIndex + 1);
  const totalRotation = normalizeRotationAngle(pdfPage.rotate + pageState.rotation);
  const baseViewport = pdfPage.getViewport({ scale: 1, rotation: totalRotation });
  const baseW = Math.max(1, baseViewport.width);
  const baseH = Math.max(1, baseViewport.height);

  const scale = Math.min(2.2, 2800 / Math.max(baseW, baseH));
  const viewport = pdfPage.getViewport({ scale, rotation: totalRotation });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  let cropCanvas: HTMLCanvasElement | null = null;

  try {
    await pdfPage.render({ canvas, viewport }).promise;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not obtain 2D context for page flattening.');
    }

    const cw = canvas.width;
    const ch = canvas.height;
    const bleedPx = PATCH_BLEED_PT * scale;

    // 1. Original Text Background Patches
    for (const edited of pageState.editedTexts) {
      ctx.fillStyle = edited.bgColor;
      ctx.fillRect(
        edited.originalRect.xRatio * cw - bleedPx,
        edited.originalRect.yRatio * ch - bleedPx,
        edited.originalRect.wRatio * cw + bleedPx * 2,
        edited.originalRect.hRatio * ch + bleedPx * 2,
      );
    }

    // 2. Replacement Text
    for (const edited of pageState.editedTexts) {
      if (edited.isDeleted || edited.newText.trim().length === 0) {
        continue;
      }
      const safe = sanitizeWinAnsiText(edited.newText);
      const fontSizePx = Math.max(6, Math.min(144, edited.fontSizeRatio * baseH)) * scale;
      ctx.save();
      ctx.fillStyle = edited.color;
      ctx.font = `${edited.isBold ? '700 ' : ''}${fontSizePx}px Helvetica, Arial, sans-serif`;
      ctx.textBaseline = 'top';
      const lines = safe.split('\n');
      lines.forEach((line, idx) => {
        if (line) {
          ctx.fillText(
            line,
            edited.xRatio * cw,
            edited.yRatio * ch + idx * fontSizePx * 1.15,
          );
        }
      });
      ctx.restore();
    }

    // 3. Redaction / Whiteout Boxes
    for (const redaction of pageState.redactions) {
      ctx.fillStyle = redaction.color;
      ctx.fillRect(
        redaction.rect.xRatio * cw,
        redaction.rect.yRatio * ch,
        redaction.rect.wRatio * cw,
        redaction.rect.hRatio * ch,
      );
    }

    // 3.5. Translucent Highlights
    for (const highlight of pageState.highlights) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.85, Math.max(0.1, highlight.opacity));
      ctx.fillStyle = highlight.color;
      ctx.fillRect(
        highlight.rect.xRatio * cw,
        highlight.rect.yRatio * ch,
        highlight.rect.wRatio * cw,
        highlight.rect.hRatio * ch,
      );
      ctx.restore();
    }

    // 4. Added Text Overlays
    for (const overlay of pageState.texts) {
      const safe = sanitizeWinAnsiText(overlay.text);
      if (!safe.trim()) {
        continue;
      }
      const fontSizePx = Math.max(6, Math.min(144, overlay.fontSize)) * scale;
      ctx.save();
      ctx.fillStyle = overlay.color;
      ctx.font = `${overlay.isBold ? '700 ' : ''}${fontSizePx}px Helvetica, Arial, sans-serif`;
      ctx.textBaseline = 'top';
      const lines = safe.split('\n');
      lines.forEach((line, idx) => {
        if (line) {
          ctx.fillText(
            line,
            overlay.xRatio * cw,
            overlay.yRatio * ch + idx * fontSizePx * 1.2,
          );
        }
      });
      ctx.restore();
    }

    // 4.25. Freehand Drawings
    for (const drawing of pageState.drawings) {
      if (drawing.points.length < 2) {
        continue;
      }
      ctx.save();
      ctx.strokeStyle = drawing.color;
      ctx.lineWidth = Math.max(0.75, Math.min(24, drawing.strokeWidthPt)) * scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(drawing.points[0].xRatio * cw, drawing.points[0].yRatio * ch);
      for (let i = 1; i < drawing.points.length; i += 1) {
        ctx.lineTo(drawing.points[i].xRatio * cw, drawing.points[i].yRatio * ch);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 4.5. Signature & Image Stamps
    for (const stamp of pageState.stamps) {
      decodePngDataUrl(stamp.dataUrl);
      const img = await loadImageElement(stamp.dataUrl);
      ctx.drawImage(
        img,
        stamp.rect.xRatio * cw,
        stamp.rect.yRatio * ch,
        stamp.rect.wRatio * cw,
        stamp.rect.hRatio * ch,
      );
    }

    // 5. Crop (if set)
    let outputCanvas = canvas;
    let finalWidthPt = baseW;
    let finalHeightPt = baseH;

    if (pageState.crop) {
      const sx = Math.max(0, Math.round(pageState.crop.xRatio * cw));
      const sy = Math.max(0, Math.round(pageState.crop.yRatio * ch));
      const sw = Math.max(1, Math.min(cw - sx, Math.round(pageState.crop.wRatio * cw)));
      const sh = Math.max(1, Math.min(ch - sy, Math.round(pageState.crop.hRatio * ch)));

      cropCanvas = document.createElement('canvas');
      cropCanvas.width = sw;
      cropCanvas.height = sh;
      const cropCtx = cropCanvas.getContext('2d');
      if (cropCtx) {
        cropCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
        outputCanvas = cropCanvas;
        finalWidthPt = Math.max(1, baseW * pageState.crop.wRatio);
        finalHeightPt = Math.max(1, baseH * pageState.crop.hRatio);
      }
    }

    const pngBytes = await canvasToPngBytes(outputCanvas);
    const embeddedFlat = await outDoc.embedPng(pngBytes);
    const flatPage = outDoc.addPage([finalWidthPt, finalHeightPt]);
    flatPage.drawImage(embeddedFlat, {
      x: 0,
      y: 0,
      width: finalWidthPt,
      height: finalHeightPt,
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    if (cropCanvas) {
      cropCanvas.width = 0;
      cropCanvas.height = 0;
    }
  }
}

function applyPageEdits(
  copiedPage: PDFPage,
  pageState: PageState,
  regularFont: PDFFont,
  boldFont: PDFFont,
  embeddedImages: Map<string, PDFImage>,
): void {
  const baseBox = copiedPage.getCropBox() ?? copiedPage.getMediaBox();
  const existingRotation = normalizeRotationAngle(copiedPage.getRotation().angle);
  const totalRotation = normalizeRotationAngle(existingRotation + pageState.rotation);

  copiedPage.setRotation(degrees(totalRotation));

  const displayDims = getDisplayedPageDimensions(baseBox, totalRotation);

  // 1. Original Text Background Patches (drawn first so neighboring patches never cover replacement text)
  for (const edited of pageState.editedTexts) {
    const pdfRect = screenNormRectToPdfRect(edited.originalRect, baseBox, totalRotation);
    copiedPage.drawRectangle({
      x: pdfRect.x - PATCH_BLEED_PT,
      y: pdfRect.y - PATCH_BLEED_PT,
      width: pdfRect.width + PATCH_BLEED_PT * 2,
      height: pdfRect.height + PATCH_BLEED_PT * 2,
      color: parseHexColor(edited.bgColor),
      borderWidth: 0,
    });
  }

  // 2. Replacement Text for modified original PDF text blocks
  for (const edited of pageState.editedTexts) {
    if (edited.isDeleted || edited.newText.trim().length === 0) {
      continue;
    }
    const fontSizePt = edited.fontSizeRatio * displayDims.height;
    drawNormalizedText(
      copiedPage,
      edited.newText,
      edited.xRatio,
      edited.yRatio,
      fontSizePt,
      edited.color,
      edited.isBold,
      regularFont,
      boldFont,
      baseBox,
      displayDims.height,
      totalRotation,
    );
  }

  // 3. User Redaction / Whiteout Boxes
  for (const redaction of pageState.redactions) {
    const pdfRect = screenNormRectToPdfRect(redaction.rect, baseBox, totalRotation);
    copiedPage.drawRectangle({
      x: pdfRect.x,
      y: pdfRect.y,
      width: pdfRect.width,
      height: pdfRect.height,
      color: parseHexColor(redaction.color),
      borderWidth: 0,
    });
  }

  // 3.5. Translucent Highlights
  for (const highlight of pageState.highlights) {
    const pdfRect = screenNormRectToPdfRect(highlight.rect, baseBox, totalRotation);
    copiedPage.drawRectangle({
      x: pdfRect.x,
      y: pdfRect.y,
      width: pdfRect.width,
      height: pdfRect.height,
      color: parseHexColor(highlight.color),
      opacity: Math.min(0.85, Math.max(0.1, highlight.opacity)),
      borderWidth: 0,
    });
  }

  // 4. New Added Text Overlays
  for (const overlay of pageState.texts) {
    drawNormalizedText(
      copiedPage,
      overlay.text,
      overlay.xRatio,
      overlay.yRatio,
      overlay.fontSize,
      overlay.color,
      Boolean(overlay.isBold),
      regularFont,
      boldFont,
      baseBox,
      displayDims.height,
      totalRotation,
    );
  }

  // 4.25. Freehand Drawings
  for (const drawing of pageState.drawings) {
    if (drawing.points.length < 2) {
      continue;
    }
    const lineColor = parseHexColor(drawing.color);
    const thickness = Math.max(0.75, Math.min(24, drawing.strokeWidthPt));
    for (let i = 1; i < drawing.points.length; i += 1) {
      const startPt = screenNormToPdfPoint(
        drawing.points[i - 1].xRatio,
        drawing.points[i - 1].yRatio,
        baseBox,
        totalRotation,
      );
      const endPt = screenNormToPdfPoint(
        drawing.points[i].xRatio,
        drawing.points[i].yRatio,
        baseBox,
        totalRotation,
      );
      copiedPage.drawLine({
        start: startPt,
        end: endPt,
        thickness,
        color: lineColor,
        lineCap: LineCapStyle.Round,
      });
    }
  }

  // 4.5. Signature & Image Stamps
  for (const stamp of pageState.stamps) {
    const embedded = embeddedImages.get(stamp.dataUrl);
    if (!embedded) {
      continue;
    }
    const visW = Math.max(4, stamp.rect.wRatio * displayDims.width);
    const visH = Math.max(4, stamp.rect.hRatio * displayDims.height);
    const origin = screenNormToPdfPoint(
      stamp.rect.xRatio,
      stamp.rect.yRatio + stamp.rect.hRatio,
      baseBox,
      totalRotation,
    );
    copiedPage.drawImage(embedded, {
      x: origin.x,
      y: origin.y,
      width: visW,
      height: visH,
      rotate: degrees(totalRotation),
    });
  }

  // 5. Page CropBox
  if (pageState.crop) {
    const cropRect = screenNormRectToPdfRect(pageState.crop, baseBox, totalRotation);
    copiedPage.setCropBox(cropRect.x, cropRect.y, cropRect.width, cropRect.height);
  }
}

function shouldFlattenPage(page: PageState): boolean {
  return (
    page.redactions.length > 0 ||
    page.editedTexts.length > 0 ||
    page.crop !== null
  );
}

export type PdfSourceInput = ArrayBuffer | Record<string, ArrayBuffer>;

async function buildDocumentFromPageStates(
  sources: PdfSourceInput,
  targetPages: PageState[],
  pdfDocs?: Record<string, PDFDocumentProxy>,
): Promise<Uint8Array> {
  if (targetPages.length === 0) {
    throw new Error('Cannot export an empty PDF with zero pages.');
  }

  const loadedDocs = new Map<string, PDFDocument>();
  const getSourceDoc = async (sourceId: string): Promise<PDFDocument> => {
    const existing = loadedDocs.get(sourceId);
    if (existing) {
      return existing;
    }

    const bytes =
      sources instanceof ArrayBuffer ? sources : sources[sourceId];
    if (!bytes) {
      throw new Error(`Missing source PDF buffer for "${sourceId}".`);
    }

    const doc = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    loadedDocs.set(sourceId, doc);
    return doc;
  };

  const outDoc = await PDFDocument.create({ updateMetadata: false });

  const regularFont = await outDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);

  const canFlattenInBrowser = typeof document !== 'undefined' && pdfDocs !== undefined;

  const embeddedImages = new Map<string, PDFImage>();
  for (const page of targetPages) {
    const willFlatten =
      canFlattenInBrowser &&
      Boolean(pdfDocs[page.sourceId]) &&
      shouldFlattenPage(page);
    if (willFlatten) {
      continue;
    }
    for (const stamp of page.stamps) {
      if (!embeddedImages.has(stamp.dataUrl)) {
        const pngBytes = decodePngDataUrl(stamp.dataUrl);
        const image = await outDoc.embedPng(pngBytes);
        embeddedImages.set(stamp.dataUrl, image);
      }
    }
  }

  for (const state of targetPages) {
    const sourcePdfProxy = canFlattenInBrowser ? pdfDocs[state.sourceId] : undefined;

    if (sourcePdfProxy && shouldFlattenPage(state)) {
      // Truly destroy underlying text/margin streams on redacted, text-edited, or cropped pages
      await appendFlattenedRedactedPage(outDoc, sourcePdfProxy, state);
      continue;
    }

    const srcDoc = await getSourceDoc(state.sourceId);
    const [copiedPage] = await outDoc.copyPages(srcDoc, [state.originalIndex]);
    applyPageEdits(copiedPage, state, regularFont, boldFont, embeddedImages);
    outDoc.addPage(copiedPage);
  }

  // Strip identifying producer/creator metadata for privacy
  outDoc.setProducer('');
  outDoc.setCreator('');
  outDoc.setTitle('');
  outDoc.setAuthor('');
  outDoc.setSubject('');

  return outDoc.save();
}

/**
 * Exports all active pages in their current order with rotations, crops,
 * redactions, and text overlays flattened into a clean PDF byte array.
 */
export async function exportEditedPdf(
  sources: PdfSourceInput,
  pages: PageState[],
  pdfDocs?: Record<string, PDFDocumentProxy>,
): Promise<Uint8Array> {
  return buildDocumentFromPageStates(sources, pages, pdfDocs);
}

/**
 * Extracts a selected subset of pages (by 0-based indices into `pages`) into a
 * standalone PDF document, preserving their edits.
 */
export async function extractPagesPdf(
  sources: PdfSourceInput,
  pages: PageState[],
  selectedIndices: number[],
  pdfDocs?: Record<string, PDFDocumentProxy>,
): Promise<Uint8Array> {
  const uniqueSorted = Array.from(new Set(selectedIndices))
    .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < pages.length)
    .sort((a, b) => a - b);

  if (uniqueSorted.length === 0) {
    throw new Error('No valid pages were selected for extraction.');
  }

  const subset = uniqueSorted.map((idx) => pages[idx]);
  return buildDocumentFromPageStates(sources, subset, pdfDocs);
}

/**
 * Triggers a client-side file download from a Uint8Array and immediately revokes
 * the temporary Blob URL inside a finally block to avoid memory leaks.
 */
export function triggerSecureDownload(bytes: Uint8Array, filename: string): void {
  const safeName = sanitizeFilename(filename);
  const blob = new Blob([bytes.slice()], { type: 'application/pdf' });
  const objectUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';

  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  }
}
