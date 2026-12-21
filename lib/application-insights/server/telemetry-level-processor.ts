import { Span, SpanStatusCode, TraceFlags, type Context } from '@opentelemetry/api';
import { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace';
import {
  successSampleRate,
  TelemetryLevel,
  telemetryLevel,
} from '../telemetry-level';
import { config } from '../config';
import { inheritRequestIdentity } from './request-attribution';

// Determine if this process is running in a local developer environment.
// Combines common environment flags and (if present) OTEL resource attributes
// to avoid hard-coding a specific machine name.
function isLocalDev(span?: ReadableSpan): boolean {
  // 1) Prefer explicit deployment environment if provided via OTEL resource
  const res = span?.resource?.attributes as Record<string, unknown> | undefined;
  const deploymentEnv = (res?.['deployment.environment'] ?? res?.['env']) as
    | string
    | undefined;
  if (
    typeof deploymentEnv === 'string' &&
    /^(local|dev|development)$/i.test(deploymentEnv)
  ) {
    return true;
  }

  // 2) Common process environment flags
  const nodeEnv = (process.env.NODE_ENV || '').toLowerCase();
  if (nodeEnv === 'development' || nodeEnv === 'dev') return true;

  const azFuncEnv = (
    process.env.AZURE_FUNCTIONS_ENVIRONMENT || ''
  ).toLowerCase();
  if (azFuncEnv === 'development') return true;

  const appEnv = (
    process.env.APP_ENV ||
    process.env.DEPLOYMENT_ENV ||
    ''
  ).toLowerCase();
  if (appEnv === 'local' || appEnv === 'development' || appEnv === 'dev')
    return true;

  // 3) Default: not local
  return false;
}

function isExpectedNotFound(span: ReadableSpan): boolean {
  const attributes = span.attributes;
  const value =
    attributes['http.target'] ??
    attributes['http.route'] ??
    attributes['http.url'] ??
    attributes['url.full'];
  if (typeof value !== 'string') return false;
  let path = value.split('?')[0];
  try {
    path = new URL(value).pathname;
  } catch {}
  return (
    /\/matches\/[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/skill$/.test(
      path,
    ) ||
    /\/playlist\/[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/csrs$/.test(
      path,
    )
  );
}

export class TelemetryLevelProcessor implements SpanProcessor {
  constructor(
    private readonly level = telemetryLevel,
    private readonly sampleRate = successSampleRate,
  ) {}

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }
  onStart(span: Span, parentContext: Context): void {
    inheritRequestIdentity(span, parentContext);
    span.setAttribute('deployment.platform', config.platform);
    span.setAttribute('service.version', config.release);
    if (this.level === TelemetryLevel.Sampled) {
      span.setAttribute('telemetry.success_sample_rate', this.sampleRate);
    }
  }
  onEnd(span: ReadableSpan): void {
    const limiterOutcome = span.attributes['haloquery.ratelimit.outcome'];
    if (
      this.level !== TelemetryLevel.None &&
      this.level !== TelemetryLevel.Local &&
      (limiterOutcome === 'would-block' || limiterOutcome === 'blocked' || limiterOutcome === 'unavailable')
    ) return;
    switch (this.level) {
      case TelemetryLevel.None: {
        span.spanContext().traceFlags = TraceFlags.NONE;
        break;
      }
      case TelemetryLevel.Local: {
        // Only keep telemetry while running locally on any developer machine
        if (!isLocalDev(span)) {
          span.spanContext().traceFlags = TraceFlags.NONE;
        }
        break;
      }
      case TelemetryLevel.Sampled: {
        const status =
          span.attributes['http.response.status_code'] ??
          span.attributes['http.status_code'];
        const numericStatus =
          typeof status === 'number' || typeof status === 'string'
            ? Number(status)
            : 0;
        if (numericStatus === 404 && isExpectedNotFound(span)) {
          span.spanContext().traceFlags = TraceFlags.NONE;
          break;
        }
        const failure =
          span.status.code === SpanStatusCode.ERROR || numericStatus >= 400;
        const sampled =
          parseInt(span.spanContext().traceId.slice(0, 8), 16) / 0x100000000 <
          this.sampleRate;
        if (!failure && !sampled)
          span.spanContext().traceFlags = TraceFlags.NONE;
        break;
      }
      case TelemetryLevel.FailuresOnly: {
        // Ignore successful dependency/request telemetry and expected 404s for matches/skill
        const attrs = span.attributes;

        // Prefer legacy semantic key, fall back to newer http.response.status_code if present
        const rawStatus =
          (attrs['http.status_code'] as number | string | undefined) ??
          (attrs['http.response.status_code'] as number | string | undefined);

        // If we have a status code, apply filtering rules
        if (rawStatus !== undefined && rawStatus !== null) {
          const statusCode =
            typeof rawStatus === 'string' ? parseInt(rawStatus, 10) : rawStatus;
          if (!Number.isNaN(statusCode)) {
            // Drop successful telemetry (< 400)
            if (statusCode < 400) {
              span.spanContext().traceFlags = TraceFlags.NONE;
              break;
            }

            // Drop expected 404s for /matches/{uuid}/skill
            if (statusCode === 404) {
              let path: string | undefined;
              if (typeof attrs['http.target'] === 'string')
                path = attrs['http.target'] as string;
              else if (typeof attrs['http.route'] === 'string')
                path = attrs['http.route'] as string;
              else if (typeof attrs['http.url'] === 'string') {
                try {
                  path = new URL(attrs['http.url'] as string).pathname;
                } catch {
                  // ignore invalid URL
                }
              }

              if (
                path &&
                (/\/matches\/[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/skill$/.test(
                  path,
                ) ||
                  /playlist\/[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/csrs/.test(
                    path,
                  ))
              ) {
                span.spanContext().traceFlags = TraceFlags.NONE;
                break;
              }
            }
          }
        }
        break;
      }
    }
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
