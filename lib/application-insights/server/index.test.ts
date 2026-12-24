/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { TelemetryLevel } from '../telemetry-level';
import { TelemetryLevelProcessor } from './telemetry-level-processor';

const mockUseAzureMonitor = jest.fn();
const mockClient = jest.fn();

jest.mock('@azure/monitor-opentelemetry', () => ({
  useAzureMonitor: mockUseAzureMonitor,
}));
jest.mock('@opentelemetry/instrumentation', () => ({
  registerInstrumentations: jest.fn(),
}));
jest.mock('@opentelemetry/instrumentation-undici', () => ({
  UndiciInstrumentation: class {},
}));
jest.mock('applicationinsights', () => ({
  TelemetryClient: class {
    config = { connectionString: '' };
    commonProperties = {};
    constructor(...args: unknown[]) {
      mockClient(...args);
    }
  },
}));
jest.mock('../config', () => ({
  config: { connectionString: 'test', platform: 'fly', release: 'abc' },
}));

it('keeps the manual client isolated from the global telemetry provider', async () => {
  const originalResourceAttributes = process.env.OTEL_RESOURCE_ATTRIBUTES;
  await import('./index');
  expect(mockUseAzureMonitor).toHaveBeenCalledTimes(1);
  expect(mockUseAzureMonitor).toHaveBeenCalledWith(
    expect.objectContaining({
      tracesPerSecond: 0,
      samplingRatio: 1,
      enableStandardMetrics: true,
    }),
  );
  expect(mockClient).toHaveBeenCalledWith('test', {
    useGlobalProviders: false,
  });
  expect(process.env.OTEL_RESOURCE_ATTRIBUTES).toContain(
    'deployment.platform=fly',
  );
  expect(process.env.OTEL_RESOURCE_ATTRIBUTES).toContain(
    'service.name=halo-query-fly',
  );
  if (originalResourceAttributes === undefined)
    delete process.env.OTEL_RESOURCE_ATTRIBUTES;
  else process.env.OTEL_RESOURCE_ATTRIBUTES = originalResourceAttributes;
});

it('redacts signed URLs and carries request identity, limiter outcomes, and W3C correlation', async () => {
  const script = `
    process.env.OTEL_SEMCONV_STABILITY_OPT_IN = 'http';
    process.env.APPLICATIONINSIGHTS_STATSBEAT_DISABLED_ALL = 'true';
    process.env.APPLICATIONINSIGHTS_SDKSTATS_DISABLED = 'true';
    delete process.env.OTEL_TRACES_SAMPLER;
    require('tsx/cjs');
    const { httpRequestAttribution } = require('./request-attribution.ts');
    const { TelemetryLevelProcessor } = require('./telemetry-level-processor.ts');
    const { useAzureMonitor } = require('@azure/monitor-opentelemetry');
    const spans = [];
    const collector = {
      onStart() {},
      onEnd(span) {
        if (span.kind === 1) spans.push({ traceId: span.spanContext().traceId, attributes: span.attributes });
      },
      forceFlush() { return Promise.resolve(); },
      shutdown() { return Promise.resolve(); },
    };
    useAzureMonitor({
      azureMonitorExporterOptions: {
        connectionString: 'InstrumentationKey=00000000-0000-0000-0000-000000000000;IngestionEndpoint=http://127.0.0.1:1',
        disableOfflineStorage: true,
      },
      enableLiveMetrics: false,
      enableStandardMetrics: false,
      tracesPerSecond: 0,
      samplingRatio: 1,
      instrumentationOptions: { http: httpRequestAttribution },
      spanProcessors: [new TelemetryLevelProcessor(3, 1), collector],
    });
    const http = require('http');
    const net = require('net');
    const server = http.createServer((request, response) => {
      response.setHeader('X-HaloQuery-RateLimit-Outcome', 'would-block');
      response.statusCode = 404;
      response.end('not found');
    });
    server.listen(0, '127.0.0.1', () => {
      const request = net.connect(server.address().port, '127.0.0.1', () => {
        request.write([
          'GET /proxy/skill.svc.halowaypoint.com/hi/matches/01234567-0123-0123-0123-0123456789ab/skill?sig=private-signature&kind=match HTTP/1.1',
          'Host: localhost',
          'Connection: close',
          'Cookie: ai_authUser=iGameLord',
          'traceparent: 00-1234567890abcdef1234567890abcdef-1234567890abcdef-01',
          '', '',
        ].join('\\r\\n'));
      });
      request.resume();
      request.on('end', () => server.close(() => {
        console.log(JSON.stringify(spans));
        process.exit(0);
      }));
      request.on('error', (error) => { console.error(error); process.exit(1); });
    });
    setTimeout(() => { console.error('timed out'); process.exit(1); }, 10000).unref();
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    cwd: __dirname,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, NODE_OPTIONS: '' },
  });
  expect({
    error: result.error?.message,
    status: result.status,
    stderr: result.stderr,
  }).toEqual({
    error: undefined,
    status: 0,
    stderr: '',
  });
  const spans = JSON.parse(result.stdout.trim());
  expect(spans).toHaveLength(1);
  expect(spans[0].traceId).toBe('1234567890abcdef1234567890abcdef');
  expect(JSON.stringify(spans[0].attributes)).not.toContain(
    'private-signature',
  );
  expect(spans[0].attributes['url.query']).toContain('kind=match');
  expect(spans[0].attributes['enduser.id']).toBe('iGameLord');
  expect(spans[0].attributes['haloquery.identity.verified']).toBe(false);
  expect(spans[0].attributes['haloquery.ratelimit.outcome']).toBe(
    'would-block',
  );
  expect(spans[0].attributes['url.path']).toContain('/matches/');

  for (const level of [TelemetryLevel.Sampled, TelemetryLevel.FailuresOnly]) {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [
        new TelemetryLevelProcessor(level, 1),
        new SimpleSpanProcessor({ exporter }),
      ],
    });
    provider
      .getTracer('test')
      .startSpan('incoming', {
        attributes: {
          ...spans[0].attributes,
          'haloquery.ratelimit.outcome': 'allowed',
        },
      })
      .end();
    expect(exporter.getFinishedSpans()).toHaveLength(0);
    await provider.shutdown();
  }
});
