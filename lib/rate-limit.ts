import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

type Bucket = 'pages' | 'proxy';
type Mode = 'off' | 'observe' | 'enforce';

export interface RateLimitDecision {
  mode: Mode;
  outcome: 'bypass' | 'allowed' | 'would-block' | 'blocked' | 'unavailable';
  bucket?: Bucket;
  retryAfter?: number;
  limit?: number;
  remaining?: number;
  reset?: number;
  pending?: Promise<unknown>;
}

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function createRequestRateLimiter(
  env: Record<string, string | undefined> = process.env,
) {
  let limits: Record<Bucket, Ratelimit[]> | undefined;
  let lastWarning = -Infinity;
  const warn = () => {
    if (Date.now() - lastWarning < 60_000) return;
    lastWarning = Date.now();
    console.warn(
      'Halo Query rate limiter unavailable; allowing requests. Check Redis configuration and connectivity.',
    );
  };

  return async (request: Request): Promise<RateLimitDecision> => {
    const mode: Mode =
      env.RATE_LIMIT_MODE === 'enforce'
        ? 'enforce'
        : env.RATE_LIMIT_MODE === 'off'
          ? 'off'
          : 'observe';
    const path = new URL(request.url).pathname;
    const bypass =
      mode === 'off' ||
      request.method === 'OPTIONS' ||
      path === '/healthz' ||
      path.startsWith('/_next/') ||
      /^\/[^/]+\.(?:png|svg|ico|webmanifest|txt|xml)$/.test(path) ||
      /^\/(?:\.well-known|images|icons|fonts|map-backgrounds|mediainfo|wasm)\//.test(
        path,
      );
    if (bypass) return { mode, outcome: 'bypass' };

    const bucket = path.startsWith('/proxy/') ? 'proxy' : 'pages';
    const ip = env.FLY_APP_NAME
      ? request.headers.get('fly-client-ip')?.trim()
      : undefined;
    const url = env.UPSTASH_REDIS_REST_URL;
    const token = env.UPSTASH_REDIS_REST_TOKEN;
    if (!ip || !url || !token) {
      if (env.FLY_APP_NAME) warn();
      return { mode, bucket, outcome: 'unavailable' };
    }

    try {
      if (!limits) {
        const redis = new Redis({ url, token, retry: { retries: 0 } });
        const make = (name: Bucket, window: '1 m' | '1 h', maximum: number) =>
          new Ratelimit({
            redis,
            limiter: Ratelimit.slidingWindow(maximum, window),
            prefix: `${env.RATE_LIMIT_PREFIX || 'halo-query:rate-limit:v1'}:${name}:${window}`,
            analytics: false,
            ephemeralCache: false,
            timeout: 500,
          });
        limits = {
          pages: [
            make(
              'pages',
              '1 m',
              positiveInteger(env.RATE_LIMIT_PAGES_PER_MINUTE, 60),
            ),
            make(
              'pages',
              '1 h',
              positiveInteger(env.RATE_LIMIT_PAGES_PER_HOUR, 1000),
            ),
          ],
          proxy: [
            make(
              'proxy',
              '1 m',
              positiveInteger(env.RATE_LIMIT_PROXY_PER_MINUTE, 2000),
            ),
            make(
              'proxy',
              '1 h',
              positiveInteger(env.RATE_LIMIT_PROXY_PER_HOUR, 10_000),
            ),
          ],
        };
      }
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(ip),
      );
      const key = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      const results = await Promise.all(
        limits[bucket].map((limit) => limit.limit(key)),
      );
      const pending = Promise.all(
        results.map((result) => result.pending),
      ).catch(warn);
      if (results.some((result) => result.reason === 'timeout')) {
        warn();
        return { mode, bucket, outcome: 'unavailable', pending };
      }
      const exceeded = results.filter((result) => !result.success);
      const selected = exceeded.length
        ? exceeded.reduce((latest, result) =>
            result.reset > latest.reset ? result : latest,
          )
        : results[0];
      return {
        mode,
        bucket,
        outcome: exceeded.length
          ? mode === 'enforce'
            ? 'blocked'
            : 'would-block'
          : 'allowed',
        retryAfter: exceeded.length
          ? Math.max(1, Math.ceil((selected.reset - Date.now()) / 1000))
          : undefined,
        limit: selected.limit,
        remaining: Math.max(0, selected.remaining),
        reset: Math.ceil(selected.reset / 1000),
        pending,
      };
    } catch {
      warn();
      return { mode, bucket, outcome: 'unavailable' };
    }
  };
}

export const checkRateLimit = createRequestRateLimiter();
