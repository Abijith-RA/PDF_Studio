import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ALLOWED_DEVICES,
  APP_VERSION_REGEX,
  createInMemoryRateLimiter,
  getDailyRateKey,
  insertWithGuardedRpcOrFallback,
  isSameOriginRequest,
  readBoundedBody,
  sendJson,
  verifySignedApiToken,
} from './_shared.ts';

const MAX_BODY_BYTES = 2048;

const ALLOWED_LEVELS = new Set(['info', 'warn', 'error']);
const ALLOWED_EVENTS = new Set([
  'pdf_loaded',
  'pdf_load_error',
  'pdf_merged',
  'pdf_merge_error',
  'pdf_exported',
  'pdf_export_error',
  'pdf_extracted',
  'pdf_extract_error',
  'render_crash',
]);
const ALLOWED_KEYS = new Set([
  'level',
  'event',
  'page_count',
  'error_code',
  'device_type',
  'app_version',
]);

const ERROR_CODE_REGEX = /^[A-Za-z0-9_-]{1,48}$/;

const isRateLimited = createInMemoryRateLimiter({
  windowMs: 60_000,
  maxPerIp: 30,
  maxGlobal: 150,
});

interface ValidatedLogRow {
  level: string;
  event: string;
  page_count: number | null;
  error_code: string | null;
  device_type: string;
  app_version: string;
}

function validateLogPayload(raw: unknown): ValidatedLogRow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) {
      return null;
    }
  }

  const { level, event, page_count, error_code, device_type, app_version } = record;

  if (typeof level !== 'string' || !ALLOWED_LEVELS.has(level)) {
    return null;
  }
  if (typeof event !== 'string' || !ALLOWED_EVENTS.has(event)) {
    return null;
  }
  if (typeof device_type !== 'string' || !ALLOWED_DEVICES.has(device_type)) {
    return null;
  }
  if (typeof app_version !== 'string' || !APP_VERSION_REGEX.test(app_version)) {
    return null;
  }

  let validatedPageCount: number | null = null;
  if (page_count !== undefined && page_count !== null) {
    if (
      typeof page_count !== 'number' ||
      !Number.isInteger(page_count) ||
      page_count < 0 ||
      page_count > 5000
    ) {
      return null;
    }
    validatedPageCount = page_count;
  }

  let validatedErrorCode: string | null = null;
  if (error_code !== undefined && error_code !== null) {
    if (typeof error_code !== 'string' || !ERROR_CODE_REGEX.test(error_code)) {
      return null;
    }
    validatedErrorCode = error_code;
  }

  return {
    level,
    event,
    page_count: validatedPageCount,
    error_code: validatedErrorCode,
    device_type,
    app_version,
  };
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  if (!isSameOriginRequest(req)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
    return;
  }

  if (!verifySignedApiToken(req)) {
    sendJson(res, 403, { ok: false, error: 'Invalid or expired request token' });
    return;
  }

  const contentType = req.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    sendJson(res, 415, { ok: false, error: 'Unsupported media type' });
    return;
  }

  const rateKey = getDailyRateKey(req, 'log');
  if (isRateLimited(rateKey)) {
    sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
    return;
  }

  let rawText: string;
  try {
    rawText = await readBoundedBody(req, MAX_BODY_BYTES);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      sendJson(res, 413, { ok: false, error: 'Payload too large' });
      return;
    }
    sendJson(res, 400, { ok: false, error: 'Invalid request stream' });
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    sendJson(res, 400, { ok: false, error: 'Malformed JSON' });
    return;
  }

  const validated = validateLogPayload(parsed);
  if (!validated) {
    sendJson(res, 400, { ok: false, error: 'Invalid log payload' });
    return;
  }

  try {
    const result = await insertWithGuardedRpcOrFallback({
      rpcName: 'guarded_insert_app_log',
      rpcParams: {
        p_bucket_key: rateKey,
        p_level: validated.level,
        p_event: validated.event,
        p_page_count: validated.page_count,
        p_error_code: validated.error_code,
        p_device_type: validated.device_type,
        p_app_version: validated.app_version,
      },
      tableName: 'app_logs',
      row: validated,
    });

    if (!result.configured) {
      sendJson(res, 202, { ok: true, stored: false });
      return;
    }

    if (result.status === 'rate_limited' || result.status === 'cap_reached') {
      sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
      return;
    }

    if (result.status !== 'ok') {
      sendJson(res, 502, { ok: false, error: 'Telemetry upstream error' });
      return;
    }

    sendJson(res, 201, { ok: true, stored: true });
  } catch {
    sendJson(res, 502, { ok: false, error: 'Telemetry upstream unavailable' });
  }
}
