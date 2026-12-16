import type {
  DetectedTextItem,
  EditedTextItem,
  NormalizedRect,
  PageState,
} from '../types/pdf';
import { getContrastingTextHex } from './pdfTextExtractor';
import { clampNormalizedRect } from './pdfValidation';

export interface GroupSelectionState {
  detectedIds: Set<string>;
  editedTextIds: Set<string>;
  textIds: Set<string>;
  redactIds: Set<string>;
  highlightIds: Set<string>;
  stampIds: Set<string>;
}

export function createEmptyGroupSelection(): GroupSelectionState {
  return {
    detectedIds: new Set(),
    editedTextIds: new Set(),
    textIds: new Set(),
    redactIds: new Set(),
    highlightIds: new Set(),
    stampIds: new Set(),
  };
}

export function countGroupSelection(sel: GroupSelectionState): number {
  return (
    sel.detectedIds.size +
    sel.editedTextIds.size +
    sel.textIds.size +
    sel.redactIds.size +
    sel.highlightIds.size +
    sel.stampIds.size
  );
}

export function cloneGroupSelection(sel: GroupSelectionState): GroupSelectionState {
  return {
    detectedIds: new Set(sel.detectedIds),
    editedTextIds: new Set(sel.editedTextIds),
    textIds: new Set(sel.textIds),
    redactIds: new Set(sel.redactIds),
    highlightIds: new Set(sel.highlightIds),
    stampIds: new Set(sel.stampIds),
  };
}

export function mergeGroupSelections(
  a: GroupSelectionState,
  b: GroupSelectionState,
): GroupSelectionState {
  return {
    detectedIds: new Set([...a.detectedIds, ...b.detectedIds]),
    editedTextIds: new Set([...a.editedTextIds, ...b.editedTextIds]),
    textIds: new Set([...a.textIds, ...b.textIds]),
    redactIds: new Set([...a.redactIds, ...b.redactIds]),
    highlightIds: new Set([...a.highlightIds, ...b.highlightIds]),
    stampIds: new Set([...a.stampIds, ...b.stampIds]),
  };
}

export function rectsIntersect(a: NormalizedRect, b: NormalizedRect): boolean {
  return !(
    a.xRatio + a.wRatio < b.xRatio ||
    b.xRatio + b.wRatio < a.xRatio ||
    a.yRatio + a.hRatio < b.yRatio ||
    b.yRatio + b.hRatio < a.yRatio
  );
}

export function estimateTextOverlayRect(
  xRatio: number,
  yRatio: number,
  text: string,
  fontSizePt: number,
  pageHeightPt: number,
): NormalizedRect {
  const lines = text.split('\n');
  const maxChars = Math.max(4, ...lines.map((l) => l.length));
  const hRatio = Math.min(
    0.5,
    Math.max(0.018, (lines.length * fontSizePt * 1.2) / Math.max(1, pageHeightPt)),
  );
  const wRatio = Math.min(0.8, Math.max(0.05, (maxChars * fontSizePt * 0.52) / 612));
  return clampNormalizedRect({ xRatio, yRatio, wRatio, hRatio });
}

export function collectItemsInMarquee(
  marquee: NormalizedRect,
  page: PageState,
  detectedTextItems: DetectedTextItem[],
  pageHeightPt: number,
): GroupSelectionState {
  const result = createEmptyGroupSelection();
  const editedById = new Set(page.editedTexts.map((et) => et.id));

  for (const item of detectedTextItems) {
    if (!editedById.has(item.id) && rectsIntersect(marquee, item.rect)) {
      result.detectedIds.add(item.id);
    }
  }

  for (const et of page.editedTexts) {
    if (et.isDeleted || et.newText.trim().length === 0) {
      continue;
    }
    const visualRect: NormalizedRect = {
      xRatio: et.xRatio,
      yRatio: et.yRatio,
      wRatio: et.originalRect.wRatio,
      hRatio: et.originalRect.hRatio,
    };
    if (rectsIntersect(marquee, visualRect)) {
      result.editedTextIds.add(et.id);
    }
  }

  for (const t of page.texts) {
    const r = estimateTextOverlayRect(
      t.xRatio,
      t.yRatio,
      t.text,
      t.fontSize,
      pageHeightPt,
    );
    if (rectsIntersect(marquee, r)) {
      result.textIds.add(t.id);
    }
  }

  for (const r of page.redactions) {
    if (rectsIntersect(marquee, r.rect)) {
      result.redactIds.add(r.id);
    }
  }

  for (const hl of page.highlights) {
    if (rectsIntersect(marquee, hl.rect)) {
      result.highlightIds.add(hl.id);
    }
  }

  for (const s of page.stamps) {
    if (rectsIntersect(marquee, s.rect)) {
      result.stampIds.add(s.id);
    }
  }

  return result;
}

export function clampCoord(value: number, maxRatio = 0.96): number {
  return Math.min(maxRatio, Math.max(0, value));
}

export function applyDeltaToSelection(
  page: PageState,
  groupSel: GroupSelectionState,
  detectedTextItems: DetectedTextItem[],
  dxRatio: number,
  dyRatio: number,
): { nextPage: PageState; nextGroupSel: GroupSelectionState } {
  const nextGroupSel = cloneGroupSelection(groupSel);
  const existingEditMap = new Map(page.editedTexts.map((e) => [e.id, e]));
  const promotedEdits: EditedTextItem[] = [];

  for (const detectedId of groupSel.detectedIds) {
    const det = detectedTextItems.find((item) => item.id === detectedId);
    if (!det) {
      continue;
    }
    if (!existingEditMap.has(det.id)) {
      promotedEdits.push({
        id: det.id,
        originalRect: { ...det.rect },
        newText: det.originalText,
        isDeleted: false,
        xRatio: clampCoord(det.rect.xRatio + dxRatio),
        yRatio: clampCoord(det.rect.yRatio + dyRatio),
        fontSizeRatio: det.fontSizeRatio,
        color: getContrastingTextHex(det.sampledBgHex),
        bgColor: det.sampledBgHex,
        isBold: false,
      });
    }
    nextGroupSel.detectedIds.delete(detectedId);
    nextGroupSel.editedTextIds.add(detectedId);
  }

  const movedExistingEdits = page.editedTexts.map((et) =>
    groupSel.editedTextIds.has(et.id)
      ? {
          ...et,
          xRatio: clampCoord(et.xRatio + dxRatio),
          yRatio: clampCoord(et.yRatio + dyRatio),
        }
      : et,
  );

  const nextPage: PageState = {
    ...page,
    editedTexts: [...movedExistingEdits, ...promotedEdits],
    texts: page.texts.map((t) =>
      groupSel.textIds.has(t.id)
        ? {
            ...t,
            xRatio: clampCoord(t.xRatio + dxRatio),
            yRatio: clampCoord(t.yRatio + dyRatio),
          }
        : t,
    ),
    redactions: page.redactions.map((r) =>
      groupSel.redactIds.has(r.id)
        ? {
            ...r,
            rect: clampNormalizedRect({
              ...r.rect,
              xRatio: clampCoord(r.rect.xRatio + dxRatio, 1 - r.rect.wRatio),
              yRatio: clampCoord(r.rect.yRatio + dyRatio, 1 - r.rect.hRatio),
            }),
          }
        : r,
    ),
    highlights: page.highlights.map((hl) =>
      groupSel.highlightIds.has(hl.id)
        ? {
            ...hl,
            rect: clampNormalizedRect({
              ...hl.rect,
              xRatio: clampCoord(hl.rect.xRatio + dxRatio, 1 - hl.rect.wRatio),
              yRatio: clampCoord(hl.rect.yRatio + dyRatio, 1 - hl.rect.hRatio),
            }),
          }
        : hl,
    ),
    stamps: page.stamps.map((s) =>
      groupSel.stampIds.has(s.id)
        ? {
            ...s,
            rect: clampNormalizedRect({
              ...s.rect,
              xRatio: clampCoord(s.rect.xRatio + dxRatio, 1 - s.rect.wRatio),
              yRatio: clampCoord(s.rect.yRatio + dyRatio, 1 - s.rect.hRatio),
            }),
          }
        : s,
    ),
  };

  return { nextPage, nextGroupSel };
}

export function deleteGroupSelectionItems(
  page: PageState,
  groupSel: GroupSelectionState,
  detectedTextItems: DetectedTextItem[],
): PageState {
  const existingEditIds = new Set(page.editedTexts.map((e) => e.id));
  const newlyDeletedDetected: EditedTextItem[] = [];

  for (const detectedId of groupSel.detectedIds) {
    if (existingEditIds.has(detectedId)) {
      continue;
    }
    const det = detectedTextItems.find((item) => item.id === detectedId);
    if (!det) {
      continue;
    }
    newlyDeletedDetected.push({
      id: det.id,
      originalRect: { ...det.rect },
      newText: '',
      isDeleted: true,
      xRatio: det.rect.xRatio,
      yRatio: det.rect.yRatio,
      fontSizeRatio: det.fontSizeRatio,
      color: '#000000',
      bgColor: det.sampledBgHex,
      isBold: false,
    });
  }

  return {
    ...page,
    editedTexts: [
      ...page.editedTexts.filter((et) => !groupSel.editedTextIds.has(et.id)),
      ...newlyDeletedDetected,
    ],
    texts: page.texts.filter((t) => !groupSel.textIds.has(t.id)),
    redactions: page.redactions.filter((r) => !groupSel.redactIds.has(r.id)),
    highlights: page.highlights.filter((hl) => !groupSel.highlightIds.has(hl.id)),
    stamps: page.stamps.filter((s) => !groupSel.stampIds.has(s.id)),
  };
}
