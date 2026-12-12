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

export interface PageState {
  id: string;
  originalIndex: number;
  rotation: 0 | 90 | 180 | 270;
  crop: NormalizedRect | null;
  texts: TextOverlay[];
  redactions: RedactionBox[];
  editedTexts: EditedTextItem[];
  thumbnailUrl: string;
}

export type DocumentSnapshot = PageState[];

export type EditorToolMode = 'view' | 'edit-text' | 'crop' | 'text' | 'redact';

export type SelectedOverlayRef =
  | { kind: 'text'; id: string }
  | { kind: 'redact'; id: string }
  | { kind: 'edited-text'; id: string }
  | null;

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}
