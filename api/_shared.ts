import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const PROCESS_SALT = randomBytes(32);
export const UPSTREAM_TIMEOUT_MS = 4000;
export const ALLOWED_DEVICES = new Set(['mobile', 'tablet', 'desktop']);
export const APP_VERSION_REGEX = /^[A-Za-z0-9._-]{1,24}$/;

export interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterConfig {
  windowMs: number;
  maxPerIp: number;
  maxGlobal: number;
}

export function createInMemoryRateLimiter(config: RateLimiterConfig) {
  const buckets = new Map<string, RateBucket>();
  let globalBucket: RateBucket = {
    count: 0,
    resetAt: Date.now() + config.windowMs,
  };

  return (rateKey: string): boolean => {
    const now = Date.now();
    if (globalBucket.resetAt <= now) {
      globalBucket = { count: 0, resetAt: now + config.windowMs };
    }
    if (globalBucket.count >= config.maxGlobal) {
      return true;
    }

    if (buckets.size > 2000) {
      for (const [key, bucket] of buckets.entries()) {
        if (bucket.resetAt <= now) {
          buckets.delete(key);
        }
      }
    }

    const existing = buckets.get(rateKey);
    if (!existing || existing.resetAt <= now) {
      buckets.set(rateKey, { count: 1, resetAt: now + config.windowMs });
      globalBucket.count += 1;
      return false;
    }

    if (existing.count >= config.maxPerIp) {
      return true;
    }

    existing.count += 1;
    globalBucket.count += 1;
    return false;
  };
}

export function sendJson(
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

export function getEphemeralRateKey(req: IncomingMessage): string {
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

  return createHmac('sha256', PROCESS_SALT).update(rawIp).digest('hex');
}

export function isSameOriginRequest(req: IncomingMessage): boolean {
  const originHeader = req.headers.origin;
  const hostHeader = req.headers.host;

  if (!originHeader) {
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

export async function readBoundedBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<string> {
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
      if (totalBytes > maxBytes) {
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

export async function insertIntoSupabaseTable(
  tableName: 'app_logs' | 'user_reports',
  row: object,
): Promise<{ configured: boolean; ok: boolean }> {
  const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    return { configured: false, ok: true };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceRoleKey,
    Prefer: 'return=minimal',
    'User-Agent': 'pdf-studio-vercel-api/1.0',
  };

  if (!serviceRoleKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceRoleKey}`;
  }

  const response = await fetch(`${supabaseUrl}/rest/v1/${tableName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(row),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });

  return { configured: true, ok: response.ok };
}
