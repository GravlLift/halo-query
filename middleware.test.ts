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

describe('middleware', () => {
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

  it('does not consult the rate limiter for dynamic or proxy requests', async () => {
    jest
      .mocked(checkRateLimit)
      .mockResolvedValue({
        mode: 'enforce',
        outcome: 'blocked',
        bucket: 'proxy',
        retryAfter: 45,
      });
    const response = await run('/proxy/halostats.svc.halowaypoint.com/test');
    expect(response?.status).toBe(200);
    expect((await run('/matches'))?.status).toBe(200);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(response?.headers.has('X-HaloQuery-RateLimit-Outcome')).toBe(false);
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
