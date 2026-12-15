/** @jest-environment-options {"url":"https://halo-query.example.test"} */
import { ApplicationInsights } from '@microsoft/applicationinsights-web';

jest.mock('../config', () => ({
  config: {
    connectionString:
      'InstrumentationKey=00000000-0000-0000-0000-000000000000;IngestionEndpoint=http://127.0.0.1:1',
    platform: 'test',
    release: 'test',
  },
}));
jest.mock('../telemetry-level', () => ({
  TelemetryLevel: { None: 0, Local: 1, FailuresOnly: 2, All: 3, Sampled: 4 },
  telemetryLevel: 4,
  successSampleRate: 0,
}));

beforeEach(() => {
  jest.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('runs an initializer registered before the browser SDK loads', () => {
  const client = new ApplicationInsights({
    config: {
      connectionString:
        'InstrumentationKey=00000000-0000-0000-0000-000000000000',
      disableTelemetry: true,
    },
  });
  const initializer = jest.fn();
  client.addTelemetryInitializer(initializer);
  client.loadAppInsights();
  client.trackException({ exception: new Error('test') });
  expect(initializer).toHaveBeenCalledWith(
    expect.objectContaining({ baseType: 'ExceptionData' }),
  );
  client.unload();
});

it('does not send OAuth callback parameters in telemetry', async () => {
  window.history.replaceState(
    {},
    '',
    '/oauth2/callback?code=query-secret#code=fragment-secret',
  );
  const { appInsights } = await import('./index');
  appInsights.config.disableTelemetry = true;
  const items: Parameters<
    Parameters<ApplicationInsights['addTelemetryInitializer']>[0]
  >[0][] = [];
  appInsights.addTelemetryInitializer((item) => {
    items.push(item);
  });
  appInsights.trackPageView();
  appInsights.trackPageView({
    uri: 'https://halo-query.example.test/players?view=matches',
    refUri:
      'https://halo-query.example.test/oauth2/callback#code=referrer-secret',
  });
  appInsights.trackDependencyData({
    id: 'callback-dependency',
    name: 'GET /test',
    target: 'https://example.com/test',
    duration: 1,
    success: false,
    responseCode: 500,
  });
  appInsights.trackException({ exception: new Error('test failure') });
  expect(items.some((item) => item.baseType === 'ExceptionData')).toBe(true);
  expect(items.some((item) => item.baseType === 'RemoteDependencyData')).toBe(
    true,
  );
  expect(JSON.stringify(items)).not.toContain('query-secret');
  expect(JSON.stringify(items)).not.toContain('fragment-secret');
  expect(JSON.stringify(items)).not.toContain('referrer-secret');
  expect(JSON.stringify(items)).toContain('/players?view=matches');
  window.history.replaceState({}, '', '/');
});

it('attaches breadcrumbs to a real SDK dependency failure and exception', async () => {
  const { breadcrumbs } = await import('./breadcrumbs');
  const { appInsights } = await import('./index');
  appInsights.config.disableTelemetry = true;
  breadcrumbs.route('/players/private-player');
  const items: Parameters<
    Parameters<ApplicationInsights['addTelemetryInitializer']>[0]
  >[0][] = [];
  appInsights.addTelemetryInitializer((item) => {
    items.push(item);
  });
  appInsights.trackDependencyData({
    id: 'test-dependency',
    name: 'GET /matches/private-match',
    target: 'https://example.com/matches/private-match',
    duration: 1,
    success: false,
    responseCode: 429,
  });
  appInsights.trackException({ exception: new Error('test failure') });
  const dependency = items.find(
    (item) => item.baseType === 'RemoteDependencyData',
  );
  const exception = items.find((item) => item.baseType === 'ExceptionData');
  const dependencyContext = JSON.stringify(dependency?.baseData?.properties);
  const exceptionContext = JSON.stringify(exception?.data?.breadcrumbs);
  expect(dependencyContext).toContain('429');
  expect(exceptionContext).toContain('429');
  expect(dependencyContext).not.toContain('private-player');
  expect(dependencyContext).not.toContain('private-match');
  expect(exceptionContext).not.toContain('private-player');
  expect(exceptionContext).not.toContain('private-match');

  const { reportLeaderboardFailure, setDatabaseFailureContext } =
    await import('../../../components/leaderboard-provider/worker-diagnostics');
  const failure = { name: 'UnknownError', message: 'private value' };
  setDatabaseFailureContext(failure, {
    operation: 'transaction',
    table: 'leaderboard',
    mode: 'r',
  });
  reportLeaderboardFailure(failure, 'getRankedEntries', 4, 0.123, 1);
  const workerException = items
    .filter((item) => item.baseType === 'ExceptionData')
    .at(-1);
  expect(workerException?.baseData?.properties).toMatchObject({
    'leaderboard.operation': 'getRankedEntries',
    'database.operation': 'transaction',
    'database.table': 'leaderboard',
    'database.mode': 'r',
  });
  expect(workerException?.data?.['service.version']).toBe('test');
  expect(workerException?.data?.breadcrumbs).toContain('429');
  expect(JSON.stringify(workerException)).not.toContain('private value');
  appInsights.unload();
});
