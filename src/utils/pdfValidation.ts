import type { NormalizedRect } from '../types/pdf';

export const MAX_PDF_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_TOTAL_PAGES = 250;
export const MAX_TOTAL_SOURCE_BYTES = 200 * 1024 * 1024; // 200 MB cumulative across merges
const PDF_MAGIC_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

export type PdfValidationResult =
  | { valid: true }
  | { valid: false; error: string };

/**
 * Validates that a user-provided File is a non-empty, <=100 MB PDF
 * with a valid .pdf extension, MIME type (when provided), and %PDF- magic bytes.
 */
export async function validatePdfFile(file: File | null | undefined): Promise<PdfValidationResult> {
  if (!file) {
    return { valid: false, error: 'No file was provided.' };
  }

  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.pdf')) {
    return {
      valid: false,
      error: 'Invalid file extension. Please select a .pdf document.',
    };
  }

  if (file.type && file.type !== 'application/pdf') {
    return {
      valid: false,
      error: `Invalid MIME type (${file.type}). Expected application/pdf.`,
    };
  }

  if (file.size === 0) {
    return { valid: false, error: 'The selected PDF file is empty (0 bytes).' };
  }

  if (file.size > MAX_PDF_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File size (${sizeMb} MB) exceeds the 100 MB browser safety limit.`,
    };
  }

  if (file.size < PDF_MAGIC_HEADER.length) {
    return {
      valid: false,
      error: 'Corrupted PDF: file is too small to contain a valid PDF header.',
    };
  }

  try {
    const headerBuffer = await file.slice(0, PDF_MAGIC_HEADER.length).arrayBuffer();
    const headerBytes = new Uint8Array(headerBuffer);
    const hasMagicHeader = PDF_MAGIC_HEADER.every(
      (expectedByte, index) => headerBytes[index] === expectedByte,
    );

    if (!hasMagicHeader) {
      return {
        valid: false,
        error: 'Invalid PDF header. The file does not start with %PDF-.',
      };
    }
  } catch {
    return {
      valid: false,
      error: 'Unable to read the selected file bytes. Please try again.',
    };
  }

  return { valid: true };
}

/**
 * Strips path traversal sequences, directory separators, null bytes,
 * and OS-unsafe filename characters; guarantees a .pdf extension.
 */
export function sanitizeFilename(rawName: string): string {
  const withoutControls = Array.from(rawName)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f;
    })
    .join('');

  let cleaned = withoutControls
    .replace(/(\.\.[/\\])+/g, '')
    .replace(/\.\./g, '')
    .replace(/[/\\]/g, '')
    .replace(/[<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip leading dots/spaces to prevent hidden or relative filenames
  cleaned = cleaned.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');

  if (!cleaned) {
    return 'edited-document.pdf';
  }

  if (cleaned.toLowerCase().endsWith('.pdf')) {
    const stem = cleaned.slice(0, -4).replace(/[.\s]+$/, '');
    return `${stem || 'edited-document'}.pdf`;
  }

  return `${cleaned}.pdf`;
}

const WIN_ANSI_REPLACEMENTS: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201A': ',',
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u2015': '-',
  '\u2026': '...',
  '\u2022': '*',
  '\u00A0': ' ',
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u2212': '-',
  '\u00D7': 'x',
  '\u00F7': '/',
};

const WIN_ANSI_EXTENDED_CHARS = new Set([
  0x20ac, // €
  0x201a, // ‚
  0x0192, // ƒ
  0x201e, // „
  0x2026, // …
  0x2020, // †
  0x2021, // ‡
  0x02c6, // ˆ
  0x2030, // ‰
  0x0160, // Š
  0x2039, // ‹
  0x0152, // Œ
  0x017d, // Ž
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // —
  0x02dc, // ˜
  0x2122, // ™
  0x0161, // š
  0x203a, // ›
  0x0153, // œ
  0x017e, // ž
  0x0178, // Ÿ
]);

/**
 * Normalizes text for pdf-lib StandardFonts (WinAnsi encoding) so control
 * characters or unsupported Unicode glyphs never cause export encoding errors.
 */
export function sanitizeWinAnsiText(input: string): string {
  const normalized = input.replace(/\r\n?/g, '\n');
  let output = '';

  for (const ch of normalized) {
    if (ch === '\n') {
      output += ch;
      continue;
    }

    const mapped = WIN_ANSI_REPLACEMENTS[ch];
    if (mapped !== undefined) {
      output += mapped;
      continue;
    }

    const code = ch.codePointAt(0);
    if (code === undefined) {
      continue;
    }

    // Strip ASCII control characters & bidi/format chars
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }

    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WIN_ANSI_EXTENDED_CHARS.has(code)
    ) {
      output += ch;
    } else {
      output += '?';
    }
  }

  return output;
}

/**
 * Parses a human-entered page range string (e.g. "1-3, 5, 7-8") into sorted,
 * deduplicated 0-based page indices with strict bounds validation.
 */
export function parsePageRange(rangeInput: string, maxPages: number): number[] {
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error('Document has no pages available.');
  }

  const trimmed = rangeInput.trim();
  if (!trimmed) {
    throw new Error('Enter at least one page number or range (e.g., 1-3, 5).');
  }

  const tokens = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (tokens.length === 0) {
    throw new Error('Enter at least one valid page number or range.');
  }

  const indices = new Set<number>();

  for (const token of tokens) {
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1], 10);
      const end = Number.parseInt(rangeMatch[2], 10);

      if (start < 1 || end > maxPages) {
        throw new Error(`Page range "${token}" is out of bounds (1-${maxPages}).`);
      }
      if (start > end) {
        throw new Error(`Invalid range "${token}": start page exceeds end page.`);
      }

      for (let pageNum = start; pageNum <= end; pageNum += 1) {
        indices.add(pageNum - 1);
      }
      continue;
    }

    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const pageNum = Number.parseInt(singleMatch[1], 10);
      if (pageNum < 1 || pageNum > maxPages) {
        throw new Error(`Page "${pageNum}" is out of bounds (1-${maxPages}).`);
      }
      indices.add(pageNum - 1);
      continue;
    }

    throw new Error(
      `Invalid page range token "${token}". Use formats like "1-3, 5, 7-8".`,
    );
  }

  return Array.from(indices).sort((a, b) => a - b);
}

/**
 * Clamps a NormalizedRect so all ratios remain within [0, 1] and fit within the page.
 */
export function clampNormalizedRect(rect: NormalizedRect): NormalizedRect {
  const xRatio = Math.min(1, Math.max(0, rect.xRatio));
  const yRatio = Math.min(1, Math.max(0, rect.yRatio));
  const wRatio = Math.min(1 - xRatio, Math.max(0, rect.wRatio));
  const hRatio = Math.min(1 - yRatio, Math.max(0, rect.hRatio));
  return { xRatio, yRatio, wRatio, hRatio };
}

/**
 * Rotates a normalized point (nx, ny) clockwise by 90 degrees.
 */
export function rotateNormalizedPointCW(
  xRatio: number,
  yRatio: number,
): { xRatio: number; yRatio: number } {
  return {
    xRatio: Math.min(1, Math.max(0, 1 - yRatio)),
    yRatio: Math.min(1, Math.max(0, xRatio)),
  };
}

/**
 * Rotates a NormalizedRect clockwise by 90 degrees.
 */
export function rotateNormalizedRectCW(rect: NormalizedRect): NormalizedRect {
  return clampNormalizedRect({
    xRatio: 1 - (rect.yRatio + rect.hRatio),
    yRatio: rect.xRatio,
    wRatio: rect.hRatio,
    hRatio: rect.wRatio,
  });
}
