/** @jest-environment node */
import {
  requestPolicy,
  retryAfterMilliseconds,
  throttledRetryDelay,
} from '../../../../libs/halo-helpers/src/request-policy';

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
    expect(retryAfterMilliseconds(null, now)).toBeUndefined();
    expect(retryAfterMilliseconds('invalid', now)).toBeUndefined();
    expect(retryAfterMilliseconds('-1', now)).toBeUndefined();
  });

  it('backs off exponentially and adds jitter without shortening server delays', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(throttledRetryDelay(1, null)).toBe(1125);
    expect(throttledRetryDelay(2, 'invalid')).toBe(2250);
    expect(throttledRetryDelay(3, '0')).toBe(4500);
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
});
