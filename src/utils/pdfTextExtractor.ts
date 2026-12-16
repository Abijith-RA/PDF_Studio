import type { PageViewport, PDFPageProxy } from 'pdfjs-dist';
import type {
  TextContent,
  TextItem,
  TextMarkedContent,
} from 'pdfjs-dist/types/src/display/api';
import type { DetectedTextItem } from '../types/pdf';
import { clampNormalizedRect } from './pdfValidation';
import { pdfjsLib } from './pdfWorker';

interface RawTextBox {
  text: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  baseY: number;
  fontHeightPx: number;
  isHorizontal: boolean;
}

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return 'str' in item && 'transform' in item;
}

function toHexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

export function isDarkHexColor(hex: string): boolean {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return false;
  }
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

export function getContrastingTextHex(bgHex: string): string {
  return isDarkHexColor(bgHex) ? '#ffffff' : '#000000';
}

interface CanvasPixelSnapshot {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function captureCanvasSnapshot(
  canvasCtx: CanvasRenderingContext2D,
): CanvasPixelSnapshot | null {
  const { width, height } = canvasCtx.canvas;
  if (width <= 0 || height <= 0 || width * height > 16_000_000) {
    return null;
  }
  try {
    return {
      width,
      height,
      data: canvasCtx.getImageData(0, 0, width, height).data,
    };
  } catch {
    return null;
  }
}

/**
 * Samples a ring just outside the text bounding box and picks the dominant
 * color mode so white, cream, colored, and dark backgrounds are all matched
 * accurately without mistaking dark backgrounds for ink.
 */
export function sampleBackgroundHexFromSnapshot(
  snapshot: CanvasPixelSnapshot | null,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  viewportWidth: number,
): string {
  if (!snapshot || viewportWidth <= 0) {
    return '#ffffff';
  }

  const dpr = snapshot.width / viewportWidth;
  const padCss = 2;
  const x0 = minX - padCss;
  const x1 = maxX + padCss;
  const y0 = minY - padCss;
  const y1 = maxY + padCss;
  const midX = (minX + maxX) / 2;
  const q1X = minX + (maxX - minX) * 0.25;
  const q3X = minX + (maxX - minX) * 0.75;
  const midY = (minY + maxY) / 2;

  const sampleCoordsCss: Array<[number, number]> = [
    [x0, y0],
    [q1X, y0],
    [midX, y0],
    [q3X, y0],
    [x1, y0],
    [x0, y1],
    [q1X, y1],
    [midX, y1],
    [q3X, y1],
    [x1, y1],
    [x0, midY],
    [x1, midY],
  ];

  const buckets = new Map<
    number,
    { count: number; sumR: number; sumG: number; sumB: number }
  >();

  for (const [cssX, cssY] of sampleCoordsCss) {
    const px = Math.min(snapshot.width - 1, Math.max(0, Math.round(cssX * dpr)));
    const py = Math.min(snapshot.height - 1, Math.max(0, Math.round(cssY * dpr)));
    const idx = (py * snapshot.width + px) * 4;
    const r = snapshot.data[idx];
    const g = snapshot.data[idx + 1];
    const b = snapshot.data[idx + 2];
    const a = snapshot.data[idx + 3];

    if (a < 128) {
      continue;
    }

    const bucketKey = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.count += 1;
      existing.sumR += r;
      existing.sumG += g;
      existing.sumB += b;
    } else {
      buckets.set(bucketKey, { count: 1, sumR: r, sumG: g, sumB: b });
    }
  }

  let bestBucket: { count: number; sumR: number; sumG: number; sumB: number } | null =
    null;
  for (const bucket of buckets.values()) {
    if (!bestBucket || bucket.count > bestBucket.count) {
      bestBucket = bucket;
    }
  }

  if (!bestBucket) {
    return '#ffffff';
  }

  return `#${toHexByte(bestBucket.sumR / bestBucket.count)}${toHexByte(
    bestBucket.sumG / bestBucket.count,
  )}${toHexByte(bestBucket.sumB / bestBucket.count)}`;
}

function canMergeHorizontalRuns(prev: RawTextBox, next: RawTextBox): boolean {
  if (!prev.isHorizontal || !next.isHorizontal) {
    return false;
  }

  const avgHeight = (prev.fontHeightPx + next.fontHeightPx) / 2;
  const baselineDiff = Math.abs(prev.baseY - next.baseY);
  const heightDiff = Math.abs(prev.fontHeightPx - next.fontHeightPx);

  if (baselineDiff > Math.max(3.5, avgHeight * 0.35)) {
    return false;
  }
  if (heightDiff > Math.max(3.5, avgHeight * 0.35)) {
    return false;
  }

  const horizontalGap = next.minX - prev.maxX;
  return horizontalGap >= -avgHeight * 0.4 && horizontalGap <= avgHeight * 1.4;
}

function mergeHorizontalRunsIntoLines(runs: RawTextBox[]): RawTextBox[] {
  if (runs.length <= 1) {
    return runs;
  }

  // Sort horizontal runs into approximate visual line buckets then left-to-right,
  // preserving separation between distinct columns via gap check below.
  const sorted = [...runs].sort((a, b) => {
    const yTol = Math.max(3, Math.min(a.fontHeightPx, b.fontHeightPx) * 0.35);
    if (Math.abs(a.baseY - b.baseY) > yTol) {
      return a.baseY - b.baseY;
    }
    return a.minX - b.minX;
  });

  const merged: RawTextBox[] = [];
  for (const run of sorted) {
    const last = merged[merged.length - 1];
    if (last && canMergeHorizontalRuns(last, run)) {
      const gap = run.minX - last.maxX;
      const needsSpace =
        gap > last.fontHeightPx * 0.18 &&
        !last.text.endsWith(' ') &&
        !run.text.startsWith(' ');

      last.text = `${last.text}${needsSpace ? ' ' : ''}${run.text}`;
      last.minX = Math.min(last.minX, run.minX);
      last.maxX = Math.max(last.maxX, run.maxX);
      last.minY = Math.min(last.minY, run.minY);
      last.maxY = Math.max(last.maxY, run.maxY);
      last.fontHeightPx = Math.max(last.fontHeightPx, run.fontHeightPx);
    } else {
      merged.push({ ...run });
    }
  }

  return merged;
}

/**
 * Extracts clickable existing PDF text lines using pdfjs-dist `getTextContent()`,
 * merging adjacent same-baseline fragments into editable lines while preserving
 * separate columns, computing normalized boxes, font ratios, and background hex colors.
 */
export async function extractPageTextItems(
  page: PDFPageProxy,
  viewport: PageViewport,
  canvasCtx: CanvasRenderingContext2D,
  preloadedTextContent?: TextContent,
): Promise<DetectedTextItem[]> {
  if (viewport.width <= 0 || viewport.height <= 0) {
    return [];
  }

  const textContent = preloadedTextContent ?? (await page.getTextContent());
  const rawBoxes: RawTextBox[] = [];

  for (const rawItem of textContent.items) {
    if (!isTextItem(rawItem) || rawItem.str.trim().length === 0) {
      continue;
    }

    const rawTransform = rawItem.transform as number[];
    if (!Array.isArray(rawTransform) || rawTransform.length < 6) {
      continue;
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

    rawBoxes.push({
      text: rawItem.str,
      minX: Math.min(...corners.map((c) => c.x)),
      maxX: Math.max(...corners.map((c) => c.x)),
      minY: Math.min(...corners.map((c) => c.y)),
      maxY: Math.max(...corners.map((c) => c.y)),
      baseY,
      fontHeightPx,
      isHorizontal: Math.abs(ay) < 0.08 && ax > 0.9,
    });
  }

  const groupedLines = mergeHorizontalRunsIntoLines(rawBoxes);
  const canvasSnapshot = captureCanvasSnapshot(canvasCtx);
  const detected: DetectedTextItem[] = [];

  groupedLines.forEach((line, lineIndex) => {
    const boxWidth = Math.max(4, line.maxX - line.minX);
    const boxHeight = Math.max(6, line.maxY - line.minY);

    const rect = clampNormalizedRect({
      xRatio: line.minX / viewport.width,
      yRatio: line.minY / viewport.height,
      wRatio: boxWidth / viewport.width,
      hRatio: boxHeight / viewport.height,
    });

    if (rect.wRatio <= 0 || rect.hRatio <= 0) {
      return;
    }

    const sampledBgHex = sampleBackgroundHexFromSnapshot(
      canvasSnapshot,
      line.minX,
      line.minY,
      line.maxX,
      line.maxY,
      viewport.width,
    );

    detected.push({
      id: `p${page.pageNumber}-line-${lineIndex}`,
      originalText: line.text.trim(),
      rect,
      fontSizeRatio: Math.min(
        0.25,
        Math.max(0.005, line.fontHeightPx / viewport.height),
      ),
      sampledBgHex,
    });
  });

  return detected;
}
