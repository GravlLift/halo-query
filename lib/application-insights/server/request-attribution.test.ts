/** @jest-environment node */
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { ROOT_CONTEXT, trace } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { TelemetryLevel } from '../telemetry-level';
import { TelemetryLevelProcessor } from './telemetry-level-processor';
import {
  httpRequestAttribution,
  telemetryIdentity,
} from './request-attribution';

describe('request account attribution', () => {
  it('reads the SDK cookie without treating malformed data as an identity', () => {
    expect(
      telemetryIdentity('other=value; ai_authUser=iGameLord%7Caccount'),
    ).toBe('iGameLord');
    expect(telemetryIdentity('ai_authUser=%E0%A4%A')).toBeUndefined();
    expect(telemetryIdentity('ai_authUser=bad%0Aidentity')).toBeUndefined();
    expect(telemetryIdentity(`ai_authUser=${'a'.repeat(129)}`)).toBeUndefined();
    expect(telemetryIdentity(undefined)).toBeUndefined();
  });

  it('attributes child spans without leaking identity to another request', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [
        new TelemetryLevelProcessor(TelemetryLevel.Sampled, 1),
        new SimpleSpanProcessor({ exporter }),
      ],
    });
    const tracer = provider.getTracer('test');
    const first = tracer.startSpan('first', {}, ROOT_CONTEXT);
    const firstRequest = new IncomingMessage(new Socket());
    firstRequest.headers.cookie = 'ai_authUser=iGameLord';
    httpRequestAttribution.requestHook?.(first, firstRequest);
    const second = tracer.startSpan('second', {}, ROOT_CONTEXT);
    const secondRequest = new IncomingMessage(new Socket());
    secondRequest.headers.cookie = 'ai_authUser=other-user';
    httpRequestAttribution.requestHook?.(second, secondRequest);
    const child = tracer.startSpan(
      'child',
      {},
      trace.setSpan(ROOT_CONTEXT, first),
    );
    const anonymous = tracer.startSpan('anonymous', {}, ROOT_CONTEXT);
    const response = new ServerResponse(firstRequest);
    httpRequestAttribution.responseHook?.(first, response);
    response.setHeader('X-HaloQuery-RateLimit-Outcome', 'would-block');
    response.emit('finish');
    child.end();
    second.end();
    anonymous.end();
    first.end();
    const spans = exporter.getFinishedSpans();
    expect(
      spans.find((span) => span.name === 'child')?.attributes,
    ).toMatchObject({
      'enduser.id': 'iGameLord',
      'haloquery.identity.source': 'client-cookie',
      'haloquery.identity.verified': false,
    });
    expect(
      spans.find((span) => span.name === 'second')?.attributes['enduser.id'],
    ).toBe('other-user');
    expect(
      spans.find((span) => span.name === 'anonymous')?.attributes['enduser.id'],
    ).toBeUndefined();
    expect(
      spans.find((span) => span.name === 'first')?.attributes[
        'haloquery.ratelimit.outcome'
      ],
    ).toBe('would-block');
    await provider.shutdown();
  });
});
