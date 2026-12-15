import { appInsights } from '../../lib/application-insights/client';
import { handleAll, retry } from 'cockatiel';

const retryEverythingPolicy = retry(handleAll, { maxAttempts: 3 });
const databaseContexts = new WeakMap<object, { table: string; mode: string }>();

export function setDatabaseFailureContext(failure: unknown, context: unknown) {
  if (
    !failure ||
    typeof failure !== 'object' ||
    !context ||
    typeof context !== 'object'
  ) {
    return;
  }
  const details = context as {
    operation?: unknown;
    table?: unknown;
    mode?: unknown;
  };
  if (details.operation !== 'transaction') return;
  databaseContexts.set(failure, {
    table:
      details.table === 'leaderboard' || details.table === 'settings'
        ? details.table
        : 'other',
    mode:
      details.mode === 'r' || details.mode === 'rw' ? details.mode : 'other',
  });
}

export function executeLeaderboardOperation<T>(
  operation: string,
  call: (onCall: (callId: number) => void) => Promise<T>,
  getWorkerRestarts: () => number,
): Promise<T> {
  let attempts = 0;
  let callId = 0;
  return retryEverythingPolicy
    .execute(({ attempt }) => {
      attempts = attempt + 1;
      return call((id) => {
        callId = id;
      });
    })
    .catch((failure: unknown) => {
      try {
        reportLeaderboardFailure(
          failure,
          operation,
          attempts,
          callId,
          getWorkerRestarts(),
        );
      } catch {}
      throw failure;
    });
}

const operations = new Set([
  'initialized',
  'addLeaderboardEntries',
  'getAllEntries',
  'getRandomEntry',
  'getGamertagIndex',
  'getSkillBuckets',
  'getRankedEntries',
  'getPlaylistEntriesCount',
  'getPlaylistAssetIds',
  'getEntries',
  'getCurrentKnowledge',
  'getDeltaEntries',
  'getDiscovererId',
]);

const errorNames = new Set([
  'AbortError',
  'DatabaseClosedError',
  'DataError',
  'InvalidStateError',
  'QuotaExceededError',
  'TransactionInactiveError',
  'TypeError',
  'UnknownError',
]);

const storageMessages = [
  'Attempt to get a record from database without an in-progress transaction',
  'Attempt to get records from database without an in-progress transaction',
];

export function reportLeaderboardFailure(
  failure: unknown,
  operation: string,
  attempts: number,
  callId: number,
  workerRestarts: number,
) {
  const details =
    failure && typeof failure === 'object'
      ? (failure as { name?: unknown; message?: unknown; stack?: unknown })
      : {};
  if (details.name === 'AbortError') return;

  const message =
    storageMessages.find(
      (known) =>
        typeof details.message === 'string' &&
        details.message.startsWith(known),
    ) ?? 'Leaderboard worker operation failed';
  const exception = new Error(message);
  exception.name =
    typeof details.name === 'string' && errorNames.has(details.name)
      ? details.name
      : 'Error';
  const frames =
    typeof details.stack === 'string'
      ? [
          ...details.stack.matchAll(
            /(\/_next\/static\/[\w./%-]+\.js)(?:\?[^\s):#]*)?:(\d+):(\d+)/g,
          ),
        ].map((frame) => `    at ${frame[1]}:${frame[2]}:${frame[3]}`)
      : [];
  exception.stack = [`${exception.name}: ${message}`, ...frames].join('\n');
  const database =
    failure && typeof failure === 'object'
      ? databaseContexts.get(failure)
      : undefined;
  appInsights.trackException({
    exception,
    properties: {
      'leaderboard.operation': operations.has(operation) ? operation : 'other',
      'leaderboard.attempts': attempts,
      'leaderboard.call_id': String(callId),
      'leaderboard.worker_restarts': workerRestarts,
      ...(database
        ? {
            'database.operation': 'transaction',
            'database.table': database.table,
            'database.mode': database.mode,
          }
        : {}),
    },
  });
}
