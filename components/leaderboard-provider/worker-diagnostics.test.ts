jest.mock('../../lib/application-insights/client', () => ({
  appInsights: { trackException: jest.fn() },
}));

import { appInsights } from '../../lib/application-insights/client';
import {
  executeLeaderboardOperation,
  reportLeaderboardFailure,
  setDatabaseFailureContext,
} from './worker-diagnostics';

const mockTrackException = appInsights.trackException as jest.Mock;
beforeEach(() => mockTrackException.mockClear());

it('reports the final worker error with allowlisted operation and retry context', () => {
  reportLeaderboardFailure(
    {
      name: 'UnknownError',
      message:
        'Attempt to get a record from database without an in-progress transaction',
      stack:
        'Error: private value\n at run (https://example.com/_next/static/chunks/worker.js?token=secret:12:34)',
    },
    'getRankedEntries',
    4,
    0.123,
    2,
  );
  const [telemetry] = mockTrackException.mock.calls[0];
  expect(telemetry.exception).toMatchObject({
    name: 'UnknownError',
    message:
      'Attempt to get a record from database without an in-progress transaction',
    stack:
      'UnknownError: Attempt to get a record from database without an in-progress transaction\n    at /_next/static/chunks/worker.js:12:34',
  });
  expect(telemetry.properties).toEqual({
    'leaderboard.operation': 'getRankedEntries',
    'leaderboard.attempts': 4,
    'leaderboard.call_id': '0.123',
    'leaderboard.worker_restarts': 2,
  });
  expect(telemetry.exception.stack).not.toContain('secret');
  expect(telemetry.exception.stack).not.toContain('private value');
});

it('does not report aborts or arbitrary operation names', () => {
  reportLeaderboardFailure({ name: 'AbortError' }, 'getEntries', 1, 1, 0);
  expect(mockTrackException).not.toHaveBeenCalled();
  reportLeaderboardFailure(null, 'private-argument', 1, 2, 0);
  expect(
    mockTrackException.mock.calls[0][0].properties['leaderboard.operation'],
  ).toBe('other');
});

it('does not send arbitrary error text or names', () => {
  reportLeaderboardFailure(
    { name: 'private-name', message: 'private data' },
    'getEntries',
    1,
    2,
    0,
  );
  const exception = mockTrackException.mock.calls[0][0].exception;
  expect(exception.name).toBe('Error');
  expect(exception.message).toBe('Leaderboard worker operation failed');
  expect(exception.stack).not.toContain('private');
});

it('reports only the final retry with transaction context and rethrows the original error', async () => {
  const failure = { name: 'UnknownError', message: 'private value' };
  setDatabaseFailureContext(failure, {
    operation: 'transaction',
    table: 'leaderboard',
    mode: 'r',
  });
  const call = jest.fn(async (onCall: (id: number) => void) => {
    onCall(0.5);
    throw failure;
  });
  await expect(
    executeLeaderboardOperation('getRankedEntries', call, () => 1),
  ).rejects.toBe(failure);
  expect(call).toHaveBeenCalledTimes(4);
  expect(mockTrackException).toHaveBeenCalledTimes(1);
  expect(mockTrackException.mock.calls[0][0].properties).toMatchObject({
    'leaderboard.attempts': 4,
    'leaderboard.call_id': '0.5',
    'leaderboard.worker_restarts': 1,
    'database.operation': 'transaction',
    'database.table': 'leaderboard',
    'database.mode': 'r',
  });
});
