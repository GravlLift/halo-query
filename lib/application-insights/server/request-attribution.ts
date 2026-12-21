import { IncomingMessage, ServerResponse } from 'node:http';
import { trace, type Context, type Span } from '@opentelemetry/api';
import type { HttpInstrumentationConfig } from '@opentelemetry/instrumentation-http';

const identities = new WeakMap<Span, string>();

export function telemetryIdentity(cookie: string | undefined) {
  const entry = cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('ai_authUser='));
  if (!entry) return undefined;
  try {
    const identity = decodeURIComponent(
      entry.slice('ai_authUser='.length),
    ).split('|')[0];
    return /^[^,;=|\s\x00-\x1f\x7f]{1,128}$/u.test(identity)
      ? identity
      : undefined;
  } catch {
    return undefined;
  }
}

function attributeIdentity(span: Span, identity: string) {
  identities.set(span, identity);
  span.setAttribute('enduser.id', identity);
  span.setAttribute('haloquery.identity.source', 'client-cookie');
  span.setAttribute('haloquery.identity.verified', false);
}

export function inheritRequestIdentity(span: Span, parentContext: Context) {
  const parent = trace.getSpan(parentContext);
  const identity = parent && identities.get(parent);
  if (identity) attributeIdentity(span, identity);
}

export const httpRequestAttribution: HttpInstrumentationConfig = {
  enabled: true,
  requestHook(span, request) {
    if (!(request instanceof IncomingMessage)) return;
    const identity = telemetryIdentity(request.headers.cookie);
    if (identity) attributeIdentity(span, identity);
  },
  responseHook(span, response) {
    if (!(response instanceof ServerResponse)) return;
    response.once('finish', () => {
      for (const field of ['mode', 'outcome', 'bucket']) {
        const value = response.getHeader(`x-haloquery-ratelimit-${field}`);
        if (typeof value === 'string')
          span.setAttribute(`haloquery.ratelimit.${field}`, value);
      }
    });
  },
};
