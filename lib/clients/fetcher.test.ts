/** @jest-environment node */
jest.mock('@gravllift/halo-helpers', () =>
  jest.requireActual('../../../../libs/halo-helpers/src/request-policy'),
);

import { createThrottledFetcher } from './fetcher';
import { requestPolicy } from '@gravllift/halo-helpers';

describe('coordinated fetcher', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { origin: 'http://localhost:3000' } },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    Reflect.deleteProperty(globalThis, 'window');
  });

  it('pauses queued calls to a throttled host without blocking other hosts', async () => {
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockImplementation(async () => new Response(null, { status: 200 }));
    const fetcher = createThrottledFetcher(send);
    await fetcher('https://example.com/first');
    const queued = fetcher('https://example.com/second');
    await fetcher('https://other.example.com/first');
    expect(send).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    await queued;
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('honors server delays and cancels calls while they are waiting', async () => {
    const send = jest.fn().mockResolvedValue(
      new Response(null, {
        status: 429,
        headers: { 'Retry-After': '60' },
      }),
    );
    const fetcher = createThrottledFetcher(send);
    await fetcher('https://example.com/first');
    const controller = new AbortController();
    const cancelled = fetcher('https://example.com/cancel', {
      signal: controller.signal,
    });
    const rejection = expect(cancelled).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await rejection;
    const queued = fetcher('https://example.com/next');
    await jest.advanceTimersByTimeAsync(59_999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await queued;
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not add the policy retry delay to the fetcher cooldown', async () => {
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
      )
      .mockImplementation(async () => new Response());
    const fetcher = createThrottledFetcher(send);
    const result = requestPolicy.execute(async () => {
      const response = await fetcher('https://example.com/test');
      if (response.status === 429)
        throw Object.assign(new Error('throttled'), { response });
      return response;
    });
    await jest.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toMatchObject({ status: 200 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends one recovery probe, backs off again on 429, then drains the queue', async () => {
    const releases: Array<(response: Response) => void> = [];
    const send = jest.fn(
      () => new Promise<Response>((resolve) => releases.push(resolve)),
    );
    const fetcher = createThrottledFetcher(send);
    const pending = Array.from({ length: 12 }, () =>
      fetcher('https://example.com/test'),
    );
    await jest.advanceTimersByTimeAsync(0);
    for (const release of releases.splice(0))
      release(new Response(null, { status: 429 }));
    await jest.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(9);
    releases.shift()?.(new Response(null, { status: 429 }));
    await jest.advanceTimersByTimeAsync(1999);
    expect(send).toHaveBeenCalledTimes(9);
    await jest.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(10);
    releases.shift()?.(new Response());
    await jest.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(12);
    for (const release of releases) release(new Response());
    await Promise.all(pending);
  });

  it('allows at most eight concurrent requests to each healthy upstream host', async () => {
    const releases: Array<(response: Response) => void> = [];
    const send = jest.fn(
      () => new Promise<Response>((resolve) => releases.push(resolve)),
    );
    const fetcher = createThrottledFetcher(send);
    const pending = Array.from({ length: 9 }, () =>
      fetcher('https://example.com/test'),
    );
    await jest.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(8);
    releases.shift()?.(new Response());
    await jest.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(9);
    for (const release of releases) release(new Response());
    await Promise.all(pending);
  });

  it('shares an other-player history cooldown without blocking self or other endpoints', async () => {
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
      )
      .mockImplementation(async () => new Response());
    const fetcher = createThrottledFetcher(send, async () => '123');
    const host = 'https://halostats.svc.halowaypoint.com';
    await fetcher(`${host}/hi/players/xuid(456)/matches?count=1`);
    const other = fetcher(`${host}/hi/players/xuid(789)/matches?count=1`);
    await fetcher(`${host}/hi/players/xuid%28123%29/matches?count=1`);
    await fetcher(`${host}/hi/players/xuid(456)/matches/count`);
    expect(send).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(1);
    await other;
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('applies unclassified throttles to all history buckets', async () => {
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
      )
      .mockImplementation(async () => new Response());
    const fetcher = createThrottledFetcher(send, async () => '123');
    const host = 'https://halostats.svc.halowaypoint.com';
    await fetcher(`${host}/hi/players/xuid(456)/matches/count`);
    const self = fetcher(`${host}/hi/players/xuid(123)/matches`);
    const other = fetcher(`${host}/hi/players/xuid(456)/matches`);
    await jest.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await Promise.all([self, other]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('does not block other-player history when self history is throttled', async () => {
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
      )
      .mockImplementation(async () => new Response());
    const fetcher = createThrottledFetcher(send, async () => '123');
    const host = 'https://halostats.svc.halowaypoint.com';
    await fetcher(`${host}/hi/players/xuid(123)/matches`);
    const self = fetcher(`${host}/hi/players/xuid(123)/matches`);
    await fetcher(`${host}/hi/players/xuid(456)/matches`);
    expect(send).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1000);
    await self;
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('keeps histories with an unknown caller in the conservative host bucket', async () => {
    const send = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockImplementation(async () => new Response());
    const fetcher = createThrottledFetcher(send, async () => undefined);
    const host = 'https://halostats.svc.halowaypoint.com';
    await fetcher(`${host}/hi/players/xuid(456)/matches`);
    const count = fetcher(`${host}/hi/players/xuid(456)/matches/count`);
    await jest.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await count;
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('shares the eight-request host limit across history buckets', async () => {
    const releases: Array<(response: Response) => void> = [];
    const send = jest.fn(
      () => new Promise<Response>((resolve) => releases.push(resolve)),
    );
    const fetcher = createThrottledFetcher(send, async () => '123');
    const host = 'https://halostats.svc.halowaypoint.com';
    const pending = Array.from({ length: 10 }, (_, index) =>
      fetcher(`${host}/hi/players/xuid(${index % 2 ? '123' : '456'})/matches`),
    );
    await jest.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(8);
    releases.shift()?.(new Response());
    await jest.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(9);
    for (const release of releases.splice(0)) release(new Response());
    await jest.advanceTimersByTimeAsync(0);
    for (const release of releases) release(new Response());
    await Promise.all(pending);
  });
});
