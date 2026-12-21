/** @jest-environment node */
import { webcrypto } from 'node:crypto';
import { createRequestRateLimiter } from './rate-limit';

const mockLimit = jest.fn();
const mockRedis = jest.fn();
const mockConfigurations: unknown[] = [];

jest.mock('@upstash/redis', () => ({
  Redis: function (...args: unknown[]) {
    mockRedis(...args);
  },
}));
jest.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow(
      limit: number,
      window: string,
    ): { limit: number; window: string } {
      return { limit, window };
    }
    limit = mockLimit;
    constructor(configuration: unknown) {
      mockConfigurations.push(configuration);
    }
  },
}));

const environment = {
  FLY_APP_NAME: 'halo-query',
  UPSTASH_REDIS_REST_URL: 'https://redis.example.com',
  UPSTASH_REDIS_REST_TOKEN: 'test',
};
const request = (path = '/matches', method = 'GET') =>
  new Request(`https://haloquery.com${path}`, {
    method,
    headers: { 'fly-client-ip': '192.0.2.1', 'x-forwarded-for': 'untrusted' },
  });

describe('shared request rate limits', () => {
  beforeAll(() =>
    Object.defineProperty(globalThis, 'crypto', {
      value: webcrypto,
      configurable: true,
    }),
  );
  beforeEach(() => {
    jest.clearAllMocks();
    mockConfigurations.length = 0;
    mockLimit.mockResolvedValue({
      success: true,
      limit: 60,
      remaining: 59,
      reset: Date.now() + 60_000,
      pending: Promise.resolve(),
    });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('uses shared hashed IP keys for both windows and separate route budgets', async () => {
    const check = createRequestRateLimiter(environment);
    expect(await check(request())).toMatchObject({
      mode: 'observe',
      outcome: 'allowed',
      bucket: 'pages',
    });
    expect(mockLimit).toHaveBeenCalledTimes(2);
    expect(mockLimit.mock.calls[0][0]).toMatch(/^[a-f0-9]{64}$/);
    expect(mockLimit.mock.calls[0][0]).toBe(mockLimit.mock.calls[1][0]);
    expect(mockConfigurations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          prefix: 'halo-query:rate-limit:v1:pages:1 m',
          limiter: { limit: 60, window: '1 m' },
        }),
        expect.objectContaining({
          prefix: 'halo-query:rate-limit:v1:proxy:1 h',
          limiter: { limit: 10_000, window: '1 h' },
        }),
      ]),
    );
    expect(
      await check(request('/proxy/halostats.svc.halowaypoint.com/test')),
    ).toMatchObject({ bucket: 'proxy' });
  });

  it('observes excess traffic by default and enforces only when configured', async () => {
    mockLimit.mockResolvedValue({
      success: false,
      limit: 60,
      remaining: -1,
      reset: Date.now() + 60_000,
      pending: Promise.resolve(),
    });
    expect(
      await createRequestRateLimiter(environment)(request()),
    ).toMatchObject({ outcome: 'would-block', remaining: 0 });
    expect(
      await createRequestRateLimiter({
        ...environment,
        RATE_LIMIT_MODE: 'enforce',
      })(request()),
    ).toMatchObject({ outcome: 'blocked', retryAfter: 60 });
  });

  it('can isolate staging and smoke-test counters from production', async () => {
    await createRequestRateLimiter({
      ...environment,
      RATE_LIMIT_PREFIX: 'halo-query:smoke-test',
    })(request());
    expect(mockConfigurations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ prefix: 'halo-query:smoke-test:pages:1 m' }),
        expect.objectContaining({ prefix: 'halo-query:smoke-test:proxy:1 h' }),
      ]),
    );
  });

  it.each([
    '/healthz',
    '/_next/static/test.js',
    '/favicon.ico',
    '/images/map.png',
  ])('bypasses %s without using Redis', async (path) => {
    expect(
      await createRequestRateLimiter(environment)(request(path)),
    ).toMatchObject({ outcome: 'bypass' });
    expect(mockLimit).not.toHaveBeenCalled();
  });

  it('bypasses preflights and supports disabling limits', async () => {
    expect(
      await createRequestRateLimiter(environment)(
        request('/proxy/test', 'OPTIONS'),
      ),
    ).toMatchObject({ outcome: 'bypass' });
    expect(
      await createRequestRateLimiter({
        ...environment,
        RATE_LIMIT_MODE: 'off',
      })(request()),
    ).toMatchObject({ outcome: 'bypass' });
    expect(mockLimit).not.toHaveBeenCalled();
  });

  it('does not trust forwarded IPs outside Fly', async () => {
    expect(
      await createRequestRateLimiter({
        UPSTASH_REDIS_REST_URL: environment.UPSTASH_REDIS_REST_URL,
      })(request()),
    ).toMatchObject({ outcome: 'unavailable' });
    expect(mockLimit).not.toHaveBeenCalled();
  });

  it('fails open on Redis errors and timeouts with an explicit diagnostic', async () => {
    mockLimit.mockRejectedValueOnce(new Error('private connection details'));
    expect(
      await createRequestRateLimiter(environment)(request()),
    ).toMatchObject({ outcome: 'unavailable' });
    mockLimit.mockResolvedValue({
      success: true,
      reason: 'timeout',
      pending: Promise.resolve(),
    });
    expect(
      await createRequestRateLimiter(environment)(request()),
    ).toMatchObject({ outcome: 'unavailable' });
    expect(console.warn).toHaveBeenCalled();
    expect(JSON.stringify(jest.mocked(console.warn).mock.calls)).not.toContain(
      'private connection details',
    );
  });
});
