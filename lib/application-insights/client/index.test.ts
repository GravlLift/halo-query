type Dependency = {
  item: {
    name: string;
    responseCode: number;
    success: boolean;
    target: string;
    properties?: Record<string, string>;
  };
};
type Telemetry = {
  baseType: string;
  baseData?: { name: string };
  data?: Record<string, string | number>;
};

const mockDependencyInitializers: ((
  dependency: Dependency,
) => boolean | void)[] = [];
const mockTelemetryInitializers: ((item: Telemetry) => boolean | void)[] = [];

jest.mock('@microsoft/applicationinsights-react-js', () => ({
  ReactPlugin: class {
    identifier = 'react';
  },
}));
jest.mock('@microsoft/applicationinsights-web', () => ({
  ApplicationInsights: class {
    addDependencyInitializer(
      initializer: (dependency: Dependency) => boolean | void,
    ) {
      mockDependencyInitializers.push(initializer);
    }
    addTelemetryInitializer(initializer: (item: Telemetry) => boolean | void) {
      mockTelemetryInitializers.push(initializer);
    }
    loadAppInsights() {}
  },
}));
jest.mock('../config', () => ({
  config: { connectionString: 'test', platform: 'fly', release: 'abc' },
}));
jest.mock('../telemetry-level', () => ({
  TelemetryLevel: { None: 0, Local: 1, FailuresOnly: 2, All: 3, Sampled: 4 },
  telemetryLevel: 4,
  successSampleRate: 0,
}));

import { breadcrumbs } from './breadcrumbs';

beforeAll(async () => {
  await import('./index');
});

it('attaches sanitized breadcrumbs to failures while dropping unsampled successes', () => {
  breadcrumbs.route('/players/SecretGamertag');
  breadcrumbs.action('MatchesQueryStarted');
  const success: Dependency = {
    item: {
      name: 'GET /private',
      responseCode: 200,
      success: true,
      target: 'https://example.com/private',
    },
  };
  expect(mockDependencyInitializers[0](success)).toBe(false);

  const failure: Dependency = {
    item: {
      name: 'GET /private',
      responseCode: 429,
      success: false,
      target: 'https://example.com/private',
    },
  };
  expect(mockDependencyInitializers[0](failure)).toBe(true);
  const context = failure.item.properties?.breadcrumbs ?? '';
  expect(context).toContain('MatchesQueryStarted');
  expect(context).toContain('429');
  expect(context).not.toContain('SecretGamertag');
  expect(context).not.toContain('/private');

  const exception: Telemetry = { baseType: 'ExceptionData' };
  mockTelemetryInitializers[0](exception);
  expect(exception.data?.breadcrumbs).toBe(context);
  expect(exception.data?.['deployment.platform']).toBe('fly');
  expect(exception.data?.['service.version']).toBe('abc');
  expect(
    mockTelemetryInitializers[0]({ baseType: 'PageviewData' }),
  ).toBeUndefined();
  expect(mockTelemetryInitializers[0]({ baseType: 'EventData' })).toBe(false);
  for (const name of ['WaypointThrottled', 'WaypointRecovered']) {
    expect(
      mockTelemetryInitializers[0]({
        baseType: 'EventData',
        baseData: { name },
      }),
    ).toBeUndefined();
  }
});

it('suppresses expected skill 404s in sampled mode', () => {
  const dependency: Dependency = {
    item: {
      name: 'GET',
      responseCode: 404,
      success: false,
      target:
        'https://example.com/matches/01234567-0123-0123-0123-0123456789ab/skill',
    },
  };
  expect(mockDependencyInitializers[0](dependency)).toBe(false);
});
