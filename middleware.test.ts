/** @jest-environment node */
import { NextRequest } from 'next/server';
import { middleware } from './middleware';
import { checkRateLimit } from './lib/rate-limit';

jest.mock('./lib/rate-limit', () => ({ checkRateLimit: jest.fn() }));

const event = { waitUntil: jest.fn() };

async function run(path: string, headers?: HeadersInit) {
  const request = new NextRequest(`https://haloquery.com${path}`, { headers });
  return middleware(request, event);
}

describe('rate limiting middleware', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(checkRateLimit)
      .mockResolvedValue({
        mode: 'observe',
        outcome: 'allowed',
        bucket: 'proxy',
      });
  });

  it('returns non-cacheable 429s with a usable Retry-After in enforcement mode', async () => {
    jest
      .mocked(checkRateLimit)
      .mockResolvedValue({
        mode: 'enforce',
        outcome: 'blocked',
        bucket: 'proxy',
        retryAfter: 45,
      });
    const response = await run('/proxy/halostats.svc.halowaypoint.com/test');
    expect(response?.status).toBe(429);
    expect(response?.headers.get('Retry-After')).toBe('45');
    expect(response?.headers.get('Cache-Control')).toContain('no-store');
    expect(response?.headers.get('X-HaloQuery-RateLimit-Outcome')).toBe(
      'blocked',
    );
    expect(await response.json()).toMatchObject({
      error: 'Too many requests',
      repository: 'https://github.com/GravlLift/halo-query',
      retryAfter: 45,
      message: expect.stringContaining(
        'run Halo Query locally or host your own instance',
      ),
    });
  });

  it('does not block observed excess traffic', async () => {
    jest
      .mocked(checkRateLimit)
      .mockResolvedValue({
        mode: 'observe',
        outcome: 'would-block',
        bucket: 'pages',
      });
    const response = await run('/matches');
    expect(response?.status).toBe(200);
    expect(response?.headers.get('X-HaloQuery-RateLimit-Outcome')).toBe(
      'would-block',
    );
    expect(response?.headers.has('Retry-After')).toBe(false);
  });

  it('preserves the Spartan-token rewrite and strips attribution cookies only from proxy requests', async () => {
    const headers = {
      origin: 'https://haloquery.com',
      cookie: 'other=value; ai_authUser=iGameLord',
      'user-agent': 'browser',
    };
    const spartan = await run(
      '/proxy/settings.svc.halowaypoint.com/spartan-token',
      headers,
    );
    expect(spartan?.headers.get('x-middleware-request-user-agent')).toContain(
      'HaloWaypoint/',
    );
    expect(spartan?.headers.has('x-middleware-request-origin')).toBe(false);
    expect(spartan?.headers.get('x-middleware-request-cookie')).toBe(
      'other=value',
    );
    const page = await run('/matches', headers);
    expect(page?.headers.get('x-middleware-request-origin')).toBe(
      headers.origin,
    );
    expect(page?.headers.get('x-middleware-request-user-agent')).toBe(
      'browser',
    );
    expect(page?.headers.get('x-middleware-request-cookie')).toBe(
      headers.cookie,
    );
  });
});
