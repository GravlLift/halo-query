/** @jest-environment node */
jest.mock('@gravllift/halo-helpers', () =>
  jest.requireActual('../../../../libs/halo-helpers/src/request-policy'),
);
import {
  requestPolicy,
  retryAfterMilliseconds,
  throttledRetryDelay,
} from '../../../../libs/halo-helpers/src/request-policy';
import { fetchWithThrottleRetries } from '../request-policy';

describe('throttled request policy', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('accepts seconds and HTTP dates but rejects unusable headers', () => {
    const now = Date.parse('2026-12-21T00:00:00Z');
    expect(retryAfterMilliseconds('30', now)).toBe(30_000);
    expect(retryAfterMilliseconds('Mon, 21 Dec 2026 00:01:00 GMT', now)).toBe(
      60_000,
    );
    expect(retryAfterMilliseconds('Mon, 21 Dec 2026 00:00:00 GMT', now)).toBe(
      0,
    );
    expect(retryAfterMilliseconds('Sun, 20 Dec 2026 23:59:00 GMT', now)).toBe(
      0,
    );
    expect(retryAfterMilliseconds(null, now)).toBeUndefined();
    expect(retryAfterMilliseconds('invalid', now)).toBeUndefined();
    expect(retryAfterMilliseconds('-1', now)).toBeUndefined();
  });

  it('backs off exponentially and adds jitter without shortening server delays', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(throttledRetryDelay(1, null)).toBe(1125);
    expect(throttledRetryDelay(2, 'invalid')).toBe(2250);
    expect(throttledRetryDelay(3, '0')).toBe(0);
    expect(throttledRetryDelay(8, null)).toBe(33_750);
    expect(throttledRetryDelay(1, '180')).toBe(180_000);
  });

  it('stops after three retries when the upstream never recovers', async () => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const error = Object.assign(new Error('throttled'), {
      response: new Response(null, { status: 429 }),
    });
    const operation = jest.fn().mockRejectedValue(error);
    const result = expect(requestPolicy.execute(operation)).rejects.toBe(error);
    await jest.runAllTimersAsync();
    await result;
    expect(operation).toHaveBeenCalledTimes(4);
  });

  it('retries a throttled response using its hint and returns the successful response', async () => {
    jest.useFakeTimers();
    const success = new Response('{}', { status: 200 });
    const send = jest
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { 'Retry-After': '1' } }),
      )
      .mockResolvedValue(success);
    const result = fetchWithThrottleRetries(send);
    await jest.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(success);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('returns the last 429 after exhausting retries', async () => {
    jest.useFakeTimers();
    const throttled = new Response('{}', {
      status: 429,
      headers: { 'Retry-After': '0' },
    });
    const send = jest.fn().mockResolvedValue(throttled);
    const result = fetchWithThrottleRetries(send);
    await jest.runAllTimersAsync();
    await expect(result).resolves.toBe(throttled);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('preserves non-throttling responses and errors', async () => {
    const response = new Response('{}', { status: 400 });
    await expect(fetchWithThrottleRetries(async () => response)).resolves.toBe(
      response,
    );
    const error = new Error('network failure');
    await expect(
      fetchWithThrottleRetries(async () => {
        throw error;
      }),
    ).rejects.toBe(error);
  });
});
