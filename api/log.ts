import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_BODY_BYTES = 2048;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const GLOBAL_RATE_MAX_REQUESTS = 150;
const UPSTREAM_TIMEOUT_MS = 4000;
const PROCESS_SALT = randomBytes(32);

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
const ALLOWED_DEVICES = new Set(['mobile', 'tablet', 'desktop']);
const ALLOWED_KEYS = new Set([
  'level',
  'event',
  'page_count',
  'error_code',
  'device_type',
  'app_version',
]);

const ERROR_CODE_REGEX = /^[A-Za-z0-9_-]{1,48}$/;
const APP_VERSION_REGEX = /^[A-Za-z0-9._-]{1,24}$/;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
let globalBucket: RateBucket = { count: 0, resetAt: Date.now() + RATE_WINDOW_MS };

interface ValidatedLogRow {
  level: string;
  event: string;
  page_count: number | null;
  error_code: string | null;
  device_type: string;
  app_version: string;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
): void {
  const payload = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(payload);
}

function getEphemeralRateKey(req: IncomingMessage): string {
  // Prefer Vercel's authoritative header over client-spoofable x-forwarded-for
  const vercelIp = req.headers['x-vercel-forwarded-for'];
  const realIp = req.headers['x-real-ip'];
  const forwarded = req.headers['x-forwarded-for'];
  const rawIp =
    typeof vercelIp === 'string' && vercelIp.trim().length > 0
      ? vercelIp.split(',')[0].trim()
      : typeof realIp === 'string' && realIp.trim().length > 0
        ? realIp.trim()
        : req.socket?.remoteAddress
          ? req.socket.remoteAddress
          : typeof forwarded === 'string'
            ? forwarded.split(',')[0].trim()
            : 'unknown';

  // One-way keyed HMAC strictly in memory; never logged or stored in Supabase
  return createHmac('sha256', PROCESS_SALT).update(rawIp).digest('hex');
}

function isRateLimited(rateKey: string): boolean {
  const now = Date.now();
  if (globalBucket.resetAt <= now) {
    globalBucket = { count: 0, resetAt: now + RATE_WINDOW_MS };
  }
  if (globalBucket.count >= GLOBAL_RATE_MAX_REQUESTS) {
    return true;
  }

  if (rateBuckets.size > 2000) {
    for (const [key, bucket] of rateBuckets.entries()) {
      if (bucket.resetAt <= now) {
        rateBuckets.delete(key);
      }
    }
  }

  const existing = rateBuckets.get(rateKey);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(rateKey, { count: 1, resetAt: now + RATE_WINDOW_MS });
    globalBucket.count += 1;
    return false;
  }

  if (existing.count >= RATE_MAX_REQUESTS) {
    return true;
  }

  existing.count += 1;
  globalBucket.count += 1;
  return false;
}

function isSameOriginRequest(req: IncomingMessage): boolean {
  const originHeader = req.headers.origin;
  const hostHeader = req.headers.host;

  if (!originHeader) {
    // On Vercel production/preview, browsers always send Origin or Sec-Fetch-Site on POST
    if (process.env.VERCEL === '1') {
      return req.headers['sec-fetch-site'] === 'same-origin';
    }
    return true;
  }

  if (!hostHeader) {
    return false;
  }

  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host === hostHeader;
  } catch {
    return false;
  }
}

async function readBoundedBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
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

  const contentType = req.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    sendJson(res, 415, { ok: false, error: 'Unsupported media type' });
    return;
  }

  const rateKey = getEphemeralRateKey(req);
  if (isRateLimited(rateKey)) {
    sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
    return;
  }

  let rawText: string;
  try {
    rawText = await readBoundedBody(req);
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

  const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    sendJson(res, 202, { ok: true, stored: false });
    return;
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      apikey: serviceRoleKey,
      Prefer: 'return=minimal',
      'User-Agent': 'pdf-studio-vercel-logger/1.0',
    };

    // Legacy service_role JWTs require Authorization: Bearer, while new sb_secret_* keys
    // are not JWTs and must only be sent via the apikey header.
    if (!serviceRoleKey.startsWith('sb_secret_')) {
      headers.Authorization = `Bearer ${serviceRoleKey}`;
    }

    const response = await fetch(`${supabaseUrl}/rest/v1/app_logs`, {
      method: 'POST',
      headers,
      body: JSON.stringify(validated),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!response.ok) {
      sendJson(res, 502, { ok: false, error: 'Telemetry upstream error' });
      return;
    }

    sendJson(res, 201, { ok: true, stored: true });
  } catch {
    sendJson(res, 502, { ok: false, error: 'Telemetry upstream unavailable' });
  }
}
