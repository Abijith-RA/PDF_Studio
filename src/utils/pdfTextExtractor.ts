import type { PageViewport, PDFPageProxy } from 'pdfjs-dist';
import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api';
import type { DetectedTextItem } from '../types/pdf';
import { clampNormalizedRect } from './pdfValidation';
import { pdfjsLib } from './pdfWorker';

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return 'str' in item && 'transform' in item;
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

function sampleBackgroundHex(
  canvasCtx: CanvasRenderingContext2D,
  cssX: number,
  cssY: number,
  viewportWidth: number,
): string {
  const canvas = canvasCtx.canvas;
  if (canvas.width <= 0 || canvas.height <= 0 || viewportWidth <= 0) {
    return '#ffffff';
  }

  const dpr = canvas.width / viewportWidth;
  const px = Math.round((cssX - 1) * dpr);
  const py = Math.round((cssY - 1) * dpr);

  if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) {
    return '#ffffff';
  }

  try {
    const pixel = canvasCtx.getImageData(px, py, 1, 1).data;
    const r = pixel[0];
    const g = pixel[1];
    const b = pixel[2];
    const a = pixel[3];

    // Default to white if transparent or likely hitting dark glyph/border pixels
    if (a < 128 || r + g + b < 240) {
      return '#ffffff';
    }

    return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
  } catch {
    return '#ffffff';
  }
}

/**
 * Extracts clickable existing PDF text runs using pdfjs-dist `getTextContent()`,
 * computing normalized bounding boxes, font size ratios, and sampled background hex colors.
 */
export async function extractPageTextItems(
  page: PDFPageProxy,
  viewport: PageViewport,
  canvasCtx: CanvasRenderingContext2D,
): Promise<DetectedTextItem[]> {
  if (viewport.width <= 0 || viewport.height <= 0) {
    return [];
  }

  const textContent = await page.getTextContent();
  const detected: DetectedTextItem[] = [];

  textContent.items.forEach((rawItem, itemIndex) => {
    if (!isTextItem(rawItem)) {
      return;
    }

    if (rawItem.str.trim().length === 0) {
      return;
    }

    const rawTransform = rawItem.transform as number[];
    if (!Array.isArray(rawTransform) || rawTransform.length < 6) {
      return;
    }

    const tx = pdfjsLib.Util.transform(
      viewport.transform as number[],
      rawTransform,
    ) as number[];

    const advLen = Math.hypot(tx[0], tx[1]);
    const ascLen = Math.hypot(tx[2], tx[3]);
    const fontHeightPx =
      ascLen > 0.5
        ? ascLen
        : advLen > 0.5
          ? advLen
          : Math.max(8, Math.abs(rawItem.height * viewport.scale));

    const widthPx = Math.max(4, Math.abs(rawItem.width * viewport.scale));

    const ax = advLen > 0.001 ? tx[0] / advLen : 1;
    const ay = advLen > 0.001 ? tx[1] / advLen : 0;
    const ux = ascLen > 0.001 ? tx[2] / ascLen : 0;
    const uy = ascLen > 0.001 ? tx[3] / ascLen : -1;

    const baseX = tx[4];
    const baseY = tx[5];

    const topAscent = fontHeightPx * 0.9;
    const bottomDescent = fontHeightPx * 0.22;

    const corners = [
      { x: baseX + ux * topAscent, y: baseY + uy * topAscent },
      { x: baseX - ux * bottomDescent, y: baseY - uy * bottomDescent },
      {
        x: baseX + ax * widthPx + ux * topAscent,
        y: baseY + ay * widthPx + uy * topAscent,
      },
      {
        x: baseX + ax * widthPx - ux * bottomDescent,
        y: baseY + ay * widthPx - uy * bottomDescent,
      },
    ];

    const minX = Math.min(...corners.map((c) => c.x));
    const maxX = Math.max(...corners.map((c) => c.x));
    const minY = Math.min(...corners.map((c) => c.y));
    const maxY = Math.max(...corners.map((c) => c.y));

    const boxWidth = Math.max(4, maxX - minX);
    const boxHeight = Math.max(6, maxY - minY);

    const rect = clampNormalizedRect({
      xRatio: minX / viewport.width,
      yRatio: minY / viewport.height,
      wRatio: boxWidth / viewport.width,
      hRatio: boxHeight / viewport.height,
    });

    if (rect.wRatio <= 0 || rect.hRatio <= 0) {
      return;
    }

    const sampledBgHex = sampleBackgroundHex(
      canvasCtx,
      minX,
      minY,
      viewport.width,
    );

    detected.push({
      id: `p${page.pageNumber}-item-${itemIndex}`,
      originalText: rawItem.str,
      rect,
      fontSizeRatio: Math.min(0.25, Math.max(0.005, fontHeightPx / viewport.height)),
      sampledBgHex,
    });
  });

  return detected;
}
