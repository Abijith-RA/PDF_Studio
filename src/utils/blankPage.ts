import { PDFDocument, rgb } from 'pdf-lib';

export type BlankPageColor = 'white' | 'black';
export type BlankPagePreset = 'match' | 'a4' | 'letter';

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const LETTER_WIDTH_PT = 612;
const LETTER_HEIGHT_PT = 792;

export function resolveBlankPageDimensions(
  preset: BlankPagePreset,
  currentPageDims: { widthPt: number; heightPt: number },
): { widthPt: number; heightPt: number } {
  if (preset === 'a4') {
    return { widthPt: A4_WIDTH_PT, heightPt: A4_HEIGHT_PT };
  }
  if (preset === 'letter') {
    return { widthPt: LETTER_WIDTH_PT, heightPt: LETTER_HEIGHT_PT };
  }

  const widthPt = Math.max(72, Math.min(3000, currentPageDims.widthPt || LETTER_WIDTH_PT));
  const heightPt = Math.max(72, Math.min(3000, currentPageDims.heightPt || LETTER_HEIGHT_PT));
  return { widthPt, heightPt };
}

export function getBlankPageCacheKey(
  widthPt: number,
  heightPt: number,
  color: BlankPageColor,
): string {
  return `blank:${Math.round(widthPt)}x${Math.round(heightPt)}:${color}`;
}

/**
 * Generates a valid single-page PDF ArrayBuffer (white blank or solid black)
 * using pdf-lib so inserted blank/black pages participate seamlessly in all
 * editor tools, Undo/Redo, export, and encrypted tab-reload storage.
 */
export async function createBlankPdfPageBuffer(
  widthPt: number,
  heightPt: number,
  color: BlankPageColor,
): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([widthPt, heightPt]);

  if (color === 'black') {
    page.drawRectangle({
      x: 0,
      y: 0,
      width: widthPt,
      height: heightPt,
      color: rgb(0, 0, 0),
      borderWidth: 0,
    });
  }

  doc.setProducer('');
  doc.setCreator('');
  const bytes = await doc.save();
  return bytes.slice().buffer;
}
