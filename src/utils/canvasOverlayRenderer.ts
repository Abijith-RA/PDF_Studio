import type { PageState } from '../types/pdf';
import { sanitizeWinAnsiText } from './pdfValidation';

const PATCH_BLEED_PT = 1.5;
const PNG_MAGIC_HEADER = [0x89, 0x50, 0x4e, 0x47] as const;

export function decodePngDataUrl(dataUrl: string): Uint8Array {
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

export function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Failed to decode stamp image for canvas rendering.'));
    img.src = dataUrl;
  });
}

/**
 * Draws all user edits (original text patches/replacements, redactions,
 * highlights, added text, freehand drawings, and stamps) onto a rendered
 * PDF page `<canvas>` context. Shared between flattening export and 2-side preview.
 */
export async function drawPageOverlaysToCanvas(
  ctx: CanvasRenderingContext2D,
  pageState: PageState,
  baseHeightPt: number,
  scale: number,
): Promise<void> {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;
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
    const fontSizePx =
      Math.max(6, Math.min(144, edited.fontSizeRatio * baseHeightPt)) * scale;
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

  // 4. Translucent Highlights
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

  // 5. Added Text Overlays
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

  // 6. Freehand Drawings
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

  // 7. Signature & Image Stamps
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
}

/**
 * Applies a normalized crop onto a newly allocated canvas if `crop` is present,
 * otherwise returns the original canvas with base point dimensions.
 */
export function applyCropToCanvas(
  sourceCanvas: HTMLCanvasElement,
  crop: PageState['crop'],
  baseWidthPt: number,
  baseHeightPt: number,
): {
  canvas: HTMLCanvasElement;
  cropCanvas: HTMLCanvasElement | null;
  widthPt: number;
  heightPt: number;
} {
  if (!crop) {
    return {
      canvas: sourceCanvas,
      cropCanvas: null,
      widthPt: baseWidthPt,
      heightPt: baseHeightPt,
    };
  }

  const cw = sourceCanvas.width;
  const ch = sourceCanvas.height;
  const sx = Math.max(0, Math.round(crop.xRatio * cw));
  const sy = Math.max(0, Math.round(crop.yRatio * ch));
  const sw = Math.max(1, Math.min(cw - sx, Math.round(crop.wRatio * cw)));
  const sh = Math.max(1, Math.min(ch - sy, Math.round(crop.hRatio * ch)));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) {
    return {
      canvas: sourceCanvas,
      cropCanvas: null,
      widthPt: baseWidthPt,
      heightPt: baseHeightPt,
    };
  }

  cropCtx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return {
    canvas: cropCanvas,
    cropCanvas,
    widthPt: Math.max(1, baseWidthPt * crop.wRatio),
    heightPt: Math.max(1, baseHeightPt * crop.hRatio),
  };
}
