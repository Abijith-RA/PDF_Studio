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

const MAX_BODY_BYTES = 4096;
const ALLOWED_CATEGORIES = new Set(['bug', 'feature', 'ui', 'other']);
const ALLOWED_CONTEXTS = new Set(['landing', 'editor']);
const ALLOWED_KEYS = new Set([
  'category',
  'message',
  'page_context',
  'device_type',
  'app_version',
]);

const isRateLimited = createInMemoryRateLimiter({
  windowMs: 5 * 60_000,
  maxPerIp: 5,
  maxGlobal: 60,
});

interface ValidatedReportRow {
  category: string;
  message: string;
  page_context: string;
  device_type: string;
  app_version: string;
}

function sanitizeReportMessage(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n');
  let cleaned = '';
  for (const ch of normalized) {
    const code = ch.codePointAt(0);
    if (code === undefined) {
      continue;
    }
    // Strip control & directional-override characters
    if (
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      continue;
    }
    if (
      ch === '\n' ||
      ch === '\t' ||
      (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f))
    ) {
      // Neutralize raw HTML angle brackets while keeping text readable
      if (ch === '<') {
        cleaned += '‹';
      } else if (ch === '>') {
        cleaned += '›';
      } else {
        cleaned += ch;
      }
    }
  }
  return cleaned.trim();
}

function validateReportPayload(raw: unknown): ValidatedReportRow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_KEYS.has(key)) {
      return null;
    }
  }

  const { category, message, page_context, device_type, app_version } = record;

  if (typeof category !== 'string' || !ALLOWED_CATEGORIES.has(category)) {
    return null;
  }
  if (typeof page_context !== 'string' || !ALLOWED_CONTEXTS.has(page_context)) {
    return null;
  }
  if (typeof device_type !== 'string' || !ALLOWED_DEVICES.has(device_type)) {
    return null;
  }
  if (typeof app_version !== 'string' || !APP_VERSION_REGEX.test(app_version)) {
    return null;
  }
  if (typeof message !== 'string') {
    return null;
  }

  const safeMessage = sanitizeReportMessage(message);
  if (safeMessage.length < 5 || safeMessage.length > 1000) {
    return null;
  }

  return {
    category,
    message: safeMessage,
    page_context,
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

  if (!verifySignedApiToken(req, { singleUse: true })) {
    sendJson(res, 403, {
      ok: false,
      error: 'Invalid or expired security token. Please try submitting again.',
    });
    return;
  }

  const contentType = req.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    sendJson(res, 415, { ok: false, error: 'Unsupported media type' });
    return;
  }

  const rateKey = getDailyRateKey(req, 'report');
  if (isRateLimited(rateKey)) {
    sendJson(res, 429, {
      ok: false,
      error: 'Too many reports submitted. Please wait a few minutes.',
    });
    return;
  }

  let rawText: string;
  try {
    rawText = await readBoundedBody(req, MAX_BODY_BYTES);
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      sendJson(res, 413, { ok: false, error: 'Report message is too large' });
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

  const validated = validateReportPayload(parsed);
  if (!validated) {
    sendJson(res, 400, {
      ok: false,
      error: 'Please enter a valid report message (5 to 1000 characters).',
    });
    return;
  }

  try {
    const result = await insertWithGuardedRpcOrFallback({
      rpcName: 'guarded_insert_user_report',
      rpcParams: {
        p_bucket_key: rateKey,
        p_category: validated.category,
        p_message: validated.message,
        p_page_context: validated.page_context,
        p_device_type: validated.device_type,
        p_app_version: validated.app_version,
      },
      tableName: 'user_reports',
      row: validated,
    });

    if (!result.configured) {
      sendJson(res, 503, {
        ok: false,
        error: 'Report storage is not configured on this server.',
      });
      return;
    }

    if (result.status === 'rate_limited') {
      sendJson(res, 429, {
        ok: false,
        error: 'Too many reports submitted. Please wait a few minutes.',
      });
      return;
    }

    if (result.status === 'cap_reached') {
      sendJson(res, 503, {
        ok: false,
        error: 'Report inbox capacity reached. Please try again later.',
      });
      return;
    }

    if (result.status !== 'ok') {
      sendJson(res, 502, { ok: false, error: 'Failed to save report upstream.' });
      return;
    }

    sendJson(res, 201, { ok: true, stored: true });
  } catch {
    sendJson(res, 502, { ok: false, error: 'Report service temporarily unavailable.' });
  }
}
