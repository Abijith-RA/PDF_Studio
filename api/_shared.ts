import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const FALLBACK_PROCESS_SECRET = randomBytes(32);
export const UPSTREAM_TIMEOUT_MS = 4000;
export const ALLOWED_DEVICES = new Set(['mobile', 'tablet', 'desktop']);
export const APP_VERSION_REGEX = /^[A-Za-z0-9._-]{1,24}$/;

const TOKEN_TTL_MS = 10 * 60_000; // 10 minutes
const usedReportJtis = new Map<string, number>();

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

function getDerivedSigningKey(): Buffer {
  const envSecret =
    process.env.API_SIGNING_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const baseKey = envSecret ? Buffer.from(envSecret, 'utf8') : FALLBACK_PROCESS_SECRET;
  return createHmac('sha256', baseKey).update('pdf-studio-api-signing-v1').digest();
}

export function getClientIp(req: IncomingMessage): string {
  const vercelIp = req.headers['x-vercel-forwarded-for'];
  const realIp = req.headers['x-real-ip'];
  const forwarded = req.headers['x-forwarded-for'];
  return typeof vercelIp === 'string' && vercelIp.trim().length > 0
    ? vercelIp.split(',')[0].trim()
    : typeof realIp === 'string' && realIp.trim().length > 0
      ? realIp.trim()
      : req.socket?.remoteAddress
        ? req.socket.remoteAddress
        : typeof forwarded === 'string'
          ? forwarded.split(',')[0].trim()
          : 'unknown';
}

/**
 * Returns a deterministic daily-rotating one-way HMAC key for rate limiting and token binding.
 * Never logs or stores the raw IP address.
 */
export function getDailyRateKey(req: IncomingMessage, scope: string): string {
  const dayUtc = new Date().toISOString().slice(0, 10);
  const rawIp = getClientIp(req);
  const hash = createHmac('sha256', getDerivedSigningKey())
    .update(`${scope}:${dayUtc}:${rawIp}`)
    .digest('hex')
    .slice(0, 32);
  return `${scope}:${dayUtc}:${hash}`;
}

function getUserAgentHash(req: IncomingMessage): string {
  const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
  return createHmac('sha256', getDerivedSigningKey())
    .update(ua)
    .digest('hex')
    .slice(0, 16);
}

interface SignedTokenPayload {
  ip: string;
  ua: string;
  iat: number;
  exp: number;
  jti: string;
}

export function mintSignedApiToken(req: IncomingMessage): string {
  const now = Date.now();
  const payload: SignedTokenPayload = {
    ip: getDailyRateKey(req, 'tok'),
    ua: getUserAgentHash(req),
    iat: now,
    exp: now + TOKEN_TTL_MS,
    jti: randomBytes(12).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getDerivedSigningKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifySignedApiToken(
  req: IncomingMessage,
  options: { singleUse?: boolean; minAgeMs?: number } = {},
): boolean {
  const rawHeader = req.headers['x-studio-token'];
  if (typeof rawHeader !== 'string' || rawHeader.length < 20 || rawHeader.length > 512) {
    return false;
  }

  const dotIdx = rawHeader.indexOf('.');
  if (dotIdx <= 0 || dotIdx === rawHeader.length - 1) {
    return false;
  }

  const encodedPayload = rawHeader.slice(0, dotIdx);
  const providedSig = rawHeader.slice(dotIdx + 1);
  const expectedSig = createHmac('sha256', getDerivedSigningKey())
    .update(encodedPayload)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig, 'utf8');
  const sigBufB = Buffer.from(expectedSig, 'utf8');
  if (sigBufA.length !== sigBufB.length || !timingSafeEqual(sigBufA, sigBufB)) {
    return false;
  }

  let payload: SignedTokenPayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as SignedTokenPayload;
  } catch {
    return false;
  }

  if (
    !payload ||
    typeof payload.ip !== 'string' ||
    typeof payload.ua !== 'string' ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number' ||
    typeof payload.jti !== 'string'
  ) {
    return false;
  }

  const now = Date.now();
  if (now > payload.exp || payload.iat > now + 5000) {
    return false;
  }

  if (options.minAgeMs && now - payload.iat < options.minAgeMs) {
    return false;
  }

  if (payload.ip !== getDailyRateKey(req, 'tok')) {
    return false;
  }

  if (payload.ua !== getUserAgentHash(req)) {
    return false;
  }

  if (options.singleUse) {
    if (usedReportJtis.size > 5000) {
      for (const [jti, exp] of usedReportJtis.entries()) {
        if (exp <= now) {
          usedReportJtis.delete(jti);
        }
      }
    }
    if (usedReportJtis.has(payload.jti)) {
      return false;
    }
    usedReportJtis.set(payload.jti, payload.exp);
  }

  return true;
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

/**
 * Strictly requires an explicit Origin header matching the Host header.
 * Never falls back to Sec-Fetch-Site (which non-browser scripts can forge freely).
 */
export function isSameOriginRequest(req: IncomingMessage): boolean {
  const originHeader = req.headers.origin;
  const hostHeader = req.headers.host;

  if (!originHeader || !hostHeader) {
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

function buildSupabaseHeaders(serviceRoleKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceRoleKey,
    'User-Agent': 'pdf-studio-vercel-api/1.0',
  };

  if (!serviceRoleKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceRoleKey}`;
  }
  return headers;
}

export type GuardedInsertOutcome =
  | { configured: false; status: 'unconfigured' }
  | { configured: true; status: 'ok' | 'rate_limited' | 'cap_reached' | 'error' };

export async function insertWithGuardedRpcOrFallback(options: {
  rpcName: 'guarded_insert_app_log' | 'guarded_insert_user_report';
  rpcParams: Record<string, unknown>;
  tableName: 'app_logs' | 'user_reports';
  row: object;
}): Promise<GuardedInsertOutcome> {
  const supabaseUrl = process.env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    return { configured: false, status: 'unconfigured' };
  }

  const headers = buildSupabaseHeaders(serviceRoleKey);

  // Attempt durable Postgres RPC (rate limiting + retention + hard row cap) first
  const rpcResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/${options.rpcName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(options.rpcParams),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });

  if (rpcResponse.ok) {
    const outcome = (await rpcResponse.json()) as unknown;
    if (outcome === 'rate_limited') {
      return { configured: true, status: 'rate_limited' };
    }
    if (outcome === 'cap_reached') {
      return { configured: true, status: 'cap_reached' };
    }
    if (outcome === 'ok') {
      return { configured: true, status: 'ok' };
    }
    return { configured: true, status: 'error' };
  }

  // Graceful fallback only if the RPC migration hasn't been executed in Supabase SQL Editor yet
  if (rpcResponse.status === 404) {
    const fallbackResponse = await fetch(`${supabaseUrl}/rest/v1/${options.tableName}`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify(options.row),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    return {
      configured: true,
      status: fallbackResponse.ok ? 'ok' : 'error',
    };
  }

  return { configured: true, status: 'error' };
}
