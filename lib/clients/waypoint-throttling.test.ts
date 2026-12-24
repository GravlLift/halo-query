/** @jest-environment node */
jest.mock('@gravllift/halo-helpers', () =>
  jest.requireActual('../../../../libs/halo-helpers/src/request-policy'),
);
jest.mock('../application-insights/client', () => ({
  appInsights: { trackEvent: jest.fn() },
}));
jest.mock('../application-insights/telemetry-level', () => ({
  telemetryLevel: 4,
  TelemetryLevel: { FailuresOnly: 2 },
}));
jest.mock('../token-persisters/client', () => ({
  tokenPersister: {
    load: () => ({ DisplayClaims: { xui: [{ xid: '12345' }] } }),
  },
}));
import { appInsights } from '../application-insights/client';
import { createWaypointObserver } from './waypoint-throttling';

const history = new URL(
  'https://halostats.svc.halowaypoint.com/hi/players/xuid(12345)/matches?start=25',
);
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: 1000 });
});
afterEach(() => {
  jest.useRealTimers();
});

it('pairs only subsequent matching successes and keeps identifiers out of events', async () => {
  const observe = createWaypointObserver();
  await observe(
    history,
    'GET',
    new Response(null, {
      status: 429,
      headers: {
        'X-HaloQuery-RateLimit-Outcome': 'allowed',
        'Retry-After': '5',
      },
    }),
    100,
    300,
  );
  expect(appInsights.trackEvent).toHaveBeenCalledWith({
    name: 'WaypointThrottled',
    properties: {
      endpoint: 'match-history',
      source: 'upstream',
      relationship: 'self',
      retryAfter: 'usable',
    },
    measurements: { queueMs: 200, networkMs: 700, retryAfterMs: 5000 },
  });
  jest.setSystemTime(6500);
  await observe(history, 'GET', new Response(), 0, 500);
  await observe(new URL('?start=50', history), 'GET', new Response(), 0, 6000);
  expect(appInsights.trackEvent).toHaveBeenCalledTimes(1);
  await observe(history, 'GET', new Response(), 1000, 6000);
  expect(appInsights.trackEvent).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: 'WaypointRecovered',
      measurements: {
        queueMs: 5000,
        networkMs: 500,
        recoveryMs: 5500,
        throttledResponses: 1,
      },
    }),
  );
  expect(
    JSON.stringify(jest.mocked(appInsights.trackEvent).mock.calls),
  ).not.toMatch(/12345|start=|halowaypoint/);
});

it('recognizes profile batches and leaves missing source evidence unattributed', async () => {
  const observe = createWaypointObserver();
  const url = new URL('/users?xuids=12345,67890', history);
  await observe(url, 'GET', new Response(null, { status: 429 }), 0, 500);
  expect(appInsights.trackEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      properties: {
        endpoint: 'profile',
        relationship: 'mixed',
        source: 'unknown',
        retryAfter: 'missing',
      },
    }),
  );
  jest.setSystemTime(602_000);
  await observe(url, 'GET', new Response(), 601_000, 601_500);
  expect(appInsights.trackEvent).toHaveBeenCalledTimes(1);
});

it.each([
  ['xuid(67890)', 'other'],
  ['xuid(12345),xuid(67890)', 'mixed'],
  ['invalid', 'unknown'],
])('classifies %s', async (players, expected) => {
  const observe = createWaypointObserver();
  await observe(
    new URL(`/hi/matches/id/skill?players=${players}`, history),
    'GET',
    new Response(null, {
      status: 429,
      headers: {
        'X-HaloQuery-RateLimit-Outcome': 'blocked',
        'Retry-After': '0',
      },
    }),
    0,
    500,
  );
  expect(appInsights.trackEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      properties: {
        endpoint: 'match-skill',
        relationship: expected,
        source: 'halo-query',
        retryAfter: 'usable',
      },
    }),
  );
});
