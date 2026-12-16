import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createInMemoryRateLimiter,
  getDailyRateKey,
  mintSignedApiToken,
  sendJson,
} from './_shared.ts';

const isTokenRateLimited = createInMemoryRateLimiter({
  windowMs: 60_000,
  maxPerIp: 20,
  maxGlobal: 200,
});

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    return;
  }

  // Reject cross-origin token fetch attempts if an Origin header is supplied
  const originHeader = req.headers.origin;
  const hostHeader = req.headers.host;
  if (originHeader) {
    try {
      if (!hostHeader || new URL(originHeader).host !== hostHeader) {
        sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
        return;
      }
    } catch {
      sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
      return;
    }
  }

  const rateKey = getDailyRateKey(req, 'mint');
  if (isTokenRateLimited(rateKey)) {
    sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
    return;
  }

  const token = mintSignedApiToken(req);
  sendJson(res, 200, { ok: true, token });
}
