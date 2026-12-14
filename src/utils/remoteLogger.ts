export type LogLevel = 'info' | 'warn' | 'error';

export type LogEventName =
  | 'pdf_loaded'
  | 'pdf_load_error'
  | 'pdf_merged'
  | 'pdf_merge_error'
  | 'pdf_exported'
  | 'pdf_export_error'
  | 'pdf_extracted'
  | 'pdf_extract_error'
  | 'render_crash';

export type SafeErrorCode =
  | 'InvalidExtension'
  | 'InvalidMimeType'
  | 'EmptyFile'
  | 'FileTooLarge'
  | 'InvalidHeader'
  | 'PasswordProtected'
  | 'MalformedPdf'
  | 'ZeroPages'
  | 'PageLimitExceeded'
  | 'TotalSizeExceeded'
  | 'RenderCrash'
  | 'ExportFailed'
  | 'ExtractFailed'
  | 'UnknownError';

interface RemoteLogPayload {
  level: LogLevel;
  event: LogEventName;
  page_count?: number;
  error_code?: SafeErrorCode;
}

const APP_VERSION = '1.0.0';
const MAX_SESSION_EVENTS = 25;
const DEDUP_WINDOW_MS = 2000;

let sessionEventCount = 0;
let lastSignature = '';
let lastSentAt = 0;

function getCoarseDeviceType(): 'mobile' | 'tablet' | 'desktop' {
  if (typeof window === 'undefined') {
    return 'desktop';
  }
  const width = window.innerWidth;
  if (width < 640) {
    return 'mobile';
  }
  if (width < 1024) {
    return 'tablet';
  }
  return 'desktop';
}

/**
 * Maps validation/runtime errors to strictly whitelisted symbolic error codes
 * so user filenames, PDF text, or file paths are never transmitted.
 */
export function classifyValidationError(message: string): SafeErrorCode {
  const lower = message.toLowerCase();
  if (lower.includes('extension')) return 'InvalidExtension';
  if (lower.includes('mime')) return 'InvalidMimeType';
  if (lower.includes('empty')) return 'EmptyFile';
  if (lower.includes('100 mb') || lower.includes('size')) return 'FileTooLarge';
  if (lower.includes('header') || lower.includes('%pdf-')) return 'InvalidHeader';
  return 'UnknownError';
}

export function classifyRuntimeError(
  err: unknown,
  fallback: SafeErrorCode = 'UnknownError',
): SafeErrorCode {
  if (err instanceof Error) {
    if (err.name === 'PasswordException') return 'PasswordProtected';
    if (err.name === 'InvalidPDFException') return 'MalformedPdf';
    const lower = err.message.toLowerCase();
    if (lower.includes('zero pages')) return 'ZeroPages';
    if (lower.includes('page limit') || lower.includes('maximum of')) {
      return 'PageLimitExceeded';
    }
    if (lower.includes('200 mb') || lower.includes('combined')) {
      return 'TotalSizeExceeded';
    }
  }
  return fallback;
}

/**
 * Sends a zero-PII operational event to same-origin `/api/log`.
 * Fails silently when running purely offline or on static hosts without `/api/log`.
 */
export function logAppEvent(payload: RemoteLogPayload): void {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return;
  }

  if (sessionEventCount >= MAX_SESSION_EVENTS) {
    return;
  }

  const now = Date.now();
  const signature = `${payload.level}:${payload.event}:${payload.error_code ?? ''}`;
  if (signature === lastSignature && now - lastSentAt < DEDUP_WINDOW_MS) {
    return;
  }

  sessionEventCount += 1;
  lastSignature = signature;
  lastSentAt = now;

  const safePageCount =
    payload.page_count !== undefined && Number.isFinite(payload.page_count)
      ? Math.max(0, Math.min(5000, Math.trunc(payload.page_count)))
      : null;

  const body = JSON.stringify({
    level: payload.level,
    event: payload.event,
    page_count: safePageCount,
    error_code: payload.error_code ?? null,
    device_type: getCoarseDeviceType(),
    app_version: APP_VERSION,
  });

  try {
    void fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {
      // Ignore network/404 errors on static hosting (GitHub Pages / local preview)
    });
  } catch {
    // Ignore synchronous fetch restrictions
  }
}

export type ReportCategory = 'bug' | 'feature' | 'ui' | 'other';
export type ReportPageContext = 'landing' | 'editor';

export interface SubmitReportResult {
  ok: boolean;
  error?: string;
}

/**
 * Submits a user feedback / bug report message to same-origin `/api/report`.
 */
export async function submitUserReport(payload: {
  category: ReportCategory;
  message: string;
  pageContext: ReportPageContext;
}): Promise<SubmitReportResult> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { ok: false, error: 'Reporting is unavailable in this environment.' };
  }

  const trimmed = payload.message.trim();
  if (trimmed.length < 5) {
    return {
      ok: false,
      error: 'Please enter at least 5 characters before submitting.',
    };
  }
  if (trimmed.length > 1000) {
    return {
      ok: false,
      error: 'Message must be 1000 characters or fewer.',
    };
  }

  try {
    const response = await fetch('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({
        category: payload.category,
        message: trimmed,
        page_context: payload.pageContext,
        device_type: getCoarseDeviceType(),
        app_version: APP_VERSION,
      }),
    });

    if (response.ok) {
      return { ok: true };
    }

    if (response.status === 404 || response.status === 405) {
      return {
        ok: false,
        error:
          'Report endpoint is not active on static-only hosting. Use the Vercel site to send reports.',
      };
    }

    try {
      const data = (await response.json()) as { error?: string };
      return {
        ok: false,
        error: data.error || 'Could not submit report. Please try again.',
      };
    } catch {
      return {
        ok: false,
        error: 'Could not submit report. Please try again.',
      };
    }
  } catch {
    return {
      ok: false,
      error: 'Network error while sending report. Please try again.',
    };
  }
}

