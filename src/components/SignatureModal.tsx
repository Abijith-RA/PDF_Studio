import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
} from 'react';
import { Eraser, ImagePlus, PenTool, Upload, X } from 'lucide-react';

interface SignatureModalProps {
  onClose: () => void;
  onPlaceStamp: (payload: {
    kind: 'signature' | 'image';
    dataUrl: string;
    aspectRatio: number;
  }) => void;
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function trimCanvasToPng(canvas: HTMLCanvasElement): {
  dataUrl: string;
  aspectRatio: number;
} | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  const { width, height } = canvas;
  const imgData = ctx.getImageData(0, 0, width, height).data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = imgData[(y * width + x) * 4 + 3];
      if (alpha > 0) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const pad = 8;
  const sx = Math.max(0, minX - pad);
  const sy = Math.max(0, minY - pad);
  const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
  const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

  const trimmed = document.createElement('canvas');
  trimmed.width = sw;
  trimmed.height = sh;
  const trimCtx = trimmed.getContext('2d');
  if (!trimCtx) {
    return null;
  }

  trimCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return {
    dataUrl: trimmed.toDataURL('image/png'),
    aspectRatio: sw / Math.max(1, sh),
  };
}

export function SignatureModal({ onClose, onPlaceStamp }: SignatureModalProps) {
  const [activeTab, setActiveTab] = useState<'draw' | 'upload'>('draw');
  const [inkColor, setInkColor] = useState('#0f172a');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [hasStroke, setHasStroke] = useState(false);

  const [uploadedPreview, setUploadedPreview] = useState<{
    dataUrl: string;
    aspectRatio: number;
    name: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const padCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = padCanvasRef.current;
    if (!canvas) {
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = 460;
    const cssHeight = 180;
    canvas.width = cssWidth * dpr;
    canvas.height = cssHeight * dpr;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    }
  }, []);

  const getPadPoint = (
    event: PointerEvent<HTMLCanvasElement>,
  ): { x: number; y: number } | null => {
    const canvas = padCanvasRef.current;
    if (!canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    return {
      x: ((event.clientX - rect.left) / rect.width) * 460,
      y: ((event.clientY - rect.top) / rect.height) * 180,
    };
  };

  const handlePadPointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (event.button !== 0) {
      return;
    }
    const pt = getPadPoint(event);
    const ctx = padCanvasRef.current?.getContext('2d');
    if (!pt || !ctx) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    isDrawingRef.current = true;
    lastPointRef.current = pt;

    ctx.strokeStyle = inkColor;
    ctx.fillStyle = inkColor;
    ctx.lineWidth = strokeWidth;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, strokeWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    setHasStroke(true);
  };

  const handlePadPointerMove = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (!isDrawingRef.current) {
      return;
    }
    const pt = getPadPoint(event);
    const prev = lastPointRef.current;
    const ctx = padCanvasRef.current?.getContext('2d');
    if (!pt || !prev || !ctx) {
      return;
    }

    ctx.strokeStyle = inkColor;
    ctx.lineWidth = strokeWidth;
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  };

  const handlePadPointerUp = (): void => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  };

  const handleClearPad = (): void => {
    const canvas = padCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    setHasStroke(false);
  };

  const handlePlaceSignature = (): void => {
    const canvas = padCanvasRef.current;
    if (!canvas) {
      return;
    }
    const result = trimCanvasToPng(canvas);
    if (!result) {
      return;
    }
    onPlaceStamp({
      kind: 'signature',
      dataUrl: result.dataUrl,
      aspectRatio: result.aspectRatio,
    });
    onClose();
  };

  const handleImageFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    setUploadError(null);
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setUploadError('Please choose a PNG, JPEG, or WebP image.');
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setUploadError('Image file exceeds the 10 MB limit.');
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1400;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));

        const offscreen = document.createElement('canvas');
        offscreen.width = targetW;
        offscreen.height = targetH;
        const ctx = offscreen.getContext('2d');
        if (!ctx) {
          setUploadError('Failed to process image.');
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const pngDataUrl = offscreen.toDataURL('image/png');
        setUploadedPreview({
          dataUrl: pngDataUrl,
          aspectRatio: targetW / Math.max(1, targetH),
          name: file.name,
        });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setUploadError('Could not decode the selected image file.');
    };
    img.src = objectUrl;
  };

  const handlePlaceImage = (): void => {
    if (!uploadedPreview) {
      return;
    }
    onPlaceStamp({
      kind: 'image',
      dataUrl: uploadedPreview.dataUrl,
      aspectRatio: uploadedPreview.aspectRatio,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="signature-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs dark:bg-slate-950/75"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <PenTool className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="signature-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Add Signature or Image
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Draw a signature or upload a PNG/JPEG stamp
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setActiveTab('draw')}
            className={[
              'flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition',
              activeTab === 'draw'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white',
            ].join(' ')}
          >
            <PenTool className="h-3.5 w-3.5" />
            Draw Signature
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={[
              'flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition',
              activeTab === 'upload'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white',
            ].join(' ')}
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Upload Image
          </button>
        </div>

        {activeTab === 'draw' ? (
          <div className="mt-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">Ink:</span>
                {[
                  { color: '#0f172a', label: 'Black' },
                  { color: '#1d4ed8', label: 'Blue' },
                  { color: '#dc2626', label: 'Red' },
                ].map((opt) => (
                  <button
                    key={opt.color}
                    type="button"
                    onClick={() => setInkColor(opt.color)}
                    aria-label={`${opt.label} ink`}
                    style={{ backgroundColor: opt.color }}
                    className={[
                      'h-5 w-5 rounded-full border-2 transition',
                      inkColor === opt.color
                        ? 'scale-110 border-blue-500 ring-2 ring-blue-500/30'
                        : 'border-white dark:border-slate-800',
                    ].join(' ')}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1">
                <span className="text-slate-500 dark:text-slate-400">Width:</span>
                {[2, 3, 5].map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setStrokeWidth(w)}
                    className={[
                      'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                      strokeWidth === w
                        ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-500/20 dark:text-blue-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
                    ].join(' ')}
                  >
                    {w}px
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleClearPad}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Eraser className="h-3 w-3" />
                Clear
              </button>
            </div>

            <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-white dark:border-slate-700">
              <canvas
                ref={padCanvasRef}
                onPointerDown={handlePadPointerDown}
                onPointerMove={handlePadPointerMove}
                onPointerUp={handlePadPointerUp}
                onPointerCancel={handlePadPointerUp}
                className="block h-[180px] w-full touch-none cursor-crosshair bg-white"
              />
              {!hasStroke && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                  Draw your signature here
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePlaceSignature}
                disabled={!hasStroke}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Place Signature
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleImageFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-6 text-center transition hover:border-blue-500 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-blue-400"
            >
              {uploadedPreview ? (
                <>
                  <img
                    src={uploadedPreview.dataUrl}
                    alt={uploadedPreview.name}
                    className="max-h-32 w-auto rounded border border-slate-200 bg-white object-contain p-1"
                  />
                  <span className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    {uploadedPreview.name} — Click to replace
                  </span>
                </>
              ) : (
                <>
                  <Upload className="mb-2 h-7 w-7 text-blue-600 dark:text-blue-400" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Click to choose PNG, JPEG, or WebP
                  </span>
                  <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Max 10 MB • Stripped of image metadata before embedding
                  </span>
                </>
              )}
            </button>

            {uploadError && (
              <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">
                {uploadError}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePlaceImage}
                disabled={!uploadedPreview}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Place Image
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
