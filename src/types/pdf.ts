export interface NormalizedRect {
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
}

export interface TextOverlay {
  id: string;
  text: string;
  xRatio: number;
  yRatio: number;
  fontSize: number;
  color: string;
  isBold?: boolean;
}

export interface RedactionBox {
  id: string;
  rect: NormalizedRect;
  color: string;
}

export interface DetectedTextItem {
  id: string;
  originalText: string;
  rect: NormalizedRect;
  fontSizeRatio: number;
  sampledBgHex: string;
}

export interface EditedTextItem {
  id: string;
  originalRect: NormalizedRect;
  newText: string;
  isDeleted: boolean;
  xRatio: number;
  yRatio: number;
  fontSizeRatio: number;
  color: string;
  bgColor: string;
  isBold: boolean;
}

export interface ImageStamp {
  id: string;
  kind: 'signature' | 'image';
  dataUrl: string;
  rect: NormalizedRect;
  aspectRatio: number;
}

export interface HighlightBox {
  id: string;
  rect: NormalizedRect;
  color: string;
  opacity: number;
}

export interface FreehandPath {
  id: string;
  points: Array<{ xRatio: number; yRatio: number }>;
  color: string;
  strokeWidthPt: number;
}

export interface PageState {
  id: string;
  sourceId: string;
  originalIndex: number;
  rotation: 0 | 90 | 180 | 270;
  crop: NormalizedRect | null;
  texts: TextOverlay[];
  redactions: RedactionBox[];
  editedTexts: EditedTextItem[];
  stamps: ImageStamp[];
  highlights: HighlightBox[];
  drawings: FreehandPath[];
  thumbnailUrl: string;
}

export type DocumentSnapshot = PageState[];

export type EditorToolMode =
  | 'view'
  | 'edit-text'
  | 'crop'
  | 'text'
  | 'redact'
  | 'highlight'
  | 'draw';

export type SelectedOverlayRef =
  | { kind: 'text'; id: string }
  | { kind: 'redact'; id: string }
  | { kind: 'edited-text'; id: string }
  | { kind: 'stamp'; id: string }
  | { kind: 'highlight'; id: string }
  | { kind: 'draw'; id: string }
  | null;

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}
