/** @jest-environment node */
jest.mock('@gravllift/halo-helpers', () =>
  jest.requireActual('../../../../libs/halo-helpers/src/request-policy'),
);

import { createThrottledFetcher } from './fetcher';

describe('coordinated fetcher', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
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
});
