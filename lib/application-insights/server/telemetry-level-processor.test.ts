/** @jest-environment node */
import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import {
  TracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace';
import { TelemetryLevel } from '../telemetry-level';
import { TelemetryLevelProcessor } from './telemetry-level-processor';

describe('sampled telemetry', () => {
  it.each([
    [TelemetryLevel.FailuresOnly, 3],
    [TelemetryLevel.Sampled, 3],
    [TelemetryLevel.None, 0],
  ])(
    'retains limiter diagnostics at level %s without enabling disabled telemetry',
    async (level, expected) => {
      const exporter = new InMemorySpanExporter();
      const provider = new TracerProvider({
        spanProcessors: [
          new TelemetryLevelProcessor(level, 0),
          new SimpleSpanProcessor({ exporter }),
        ],
      });
      const tracer = provider.getTracer('test');
      for (const outcome of ['would-block', 'blocked', 'unavailable']) {
        const span = tracer.startSpan(outcome);
        span.setAttribute('http.response.status_code', 200);
        span.setAttribute('haloquery.ratelimit.outcome', outcome);
        span.end();
      }
      expect(exporter.getFinishedSpans()).toHaveLength(expected);
      await provider.shutdown();
    },
  );
  it.each([TelemetryLevel.Sampled, TelemetryLevel.FailuresOnly])(
    'suppresses expected 404s using incoming url.path at telemetry level %s',
    async (level) => {
      const exporter = new InMemorySpanExporter();
      const provider = new TracerProvider({
        spanProcessors: [
          new TelemetryLevelProcessor(level, 1),
          new SimpleSpanProcessor({ exporter }),
        ],
      });
      const tracer = provider.getTracer('test');
      const paths = [
        '/proxy/skill.svc.halowaypoint.com/hi/matches/01234567-0123-0123-0123-0123456789ab/skill',
        '/proxy/skill.svc.halowaypoint.com/hi/playlist/01234567-0123-0123-0123-0123456789ab/csrs',
        '/proxy/skill.svc.halowaypoint.com/hi/matches/01234567-0123-0123-0123-0123456789ab/skill/extra',
      ];
      for (const path of paths) {
        const span = tracer.startSpan(path);
        span.setAttribute('http.response.status_code', 404);
        span.setAttribute('url.path', path);
        span.setAttribute('http.route', '/proxy/:path*');
        span.end();
      }
      const serverError = tracer.startSpan('server-error');
      serverError.setAttribute('http.response.status_code', 500);
      serverError.setAttribute('url.path', paths[0]);
      serverError.end();
      expect(exporter.getFinishedSpans().map((span) => span.name)).toEqual([
        paths[2],
        'server-error',
      ]);
      await provider.shutdown();
    },
  );

  it('keeps failures and drops unsampled successes and expected 404s', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [
        new TelemetryLevelProcessor(TelemetryLevel.Sampled, 0),
        new SimpleSpanProcessor({ exporter }),
      ],
    });
    const tracer = provider.getTracer('test');
    const success = tracer.startSpan('success');
    success.setAttribute('http.response.status_code', 200);
    success.end();
    const failed = tracer.startSpan('throttled');
    failed.setAttribute('http.response.status_code', 429);
    failed.end();
    const exception = tracer.startSpan('exception');
    exception.setStatus({ code: SpanStatusCode.ERROR });
    exception.end();
    const expected = tracer.startSpan('expected');
    expected.setAttribute('http.response.status_code', 404);
    expected.setAttribute(
      'url.full',
      'https://example.com/matches/01234567-0123-0123-0123-0123456789ab/skill?ignored=1',
    );
    expected.end();

    expect(exporter.getFinishedSpans().map((span) => span.name)).toEqual([
      'throttled',
      'exception',
    ]);
    expect(
      exporter.getFinishedSpans()[0].attributes[
        'telemetry.success_sample_rate'
      ],
    ).toBe(0);
    await provider.shutdown();
  });

  it('exports successful spans when the success rate is one', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [
        new TelemetryLevelProcessor(TelemetryLevel.Sampled, 1),
        new SimpleSpanProcessor({ exporter }),
      ],
    });
    provider.getTracer('test').startSpan('success').end();
    expect(exporter.getFinishedSpans()).toHaveLength(1);
    await provider.shutdown();
  });

  it.each([
    ['10000000000000000000000000000000', 2],
    ['f0000000000000000000000000000000', 0],
  ])(
    'makes the same success decision for both spans of trace %s',
    async (traceId, expected) => {
      const exporter = new InMemorySpanExporter();
      let spanId = 0;
      const provider = new TracerProvider({
        idGenerator: {
          generateTraceId: () => traceId,
          generateSpanId: () => (++spanId).toString(16).padStart(16, '0'),
        },
        spanProcessors: [
          new TelemetryLevelProcessor(TelemetryLevel.Sampled, 0.5),
          new SimpleSpanProcessor({ exporter }),
        ],
      });
      const tracer = provider.getTracer('test');
      const parent = tracer.startSpan('parent');
      const child = tracer.startSpan(
        'child',
        {},
        trace.setSpan(context.active(), parent),
      );
      child.end();
      parent.end();
      expect(exporter.getFinishedSpans()).toHaveLength(expected);
      await provider.shutdown();
    },
  );
});
