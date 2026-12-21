import {
  NextResponse,
  type NextMiddleware,
  type NextRequest,
  type NextFetchEvent,
} from 'next/server';
import { checkRateLimit } from './lib/rate-limit';

export const config = {
  matcher: '/((?!_next/static|_next/image|healthz).*)',
};

export const middleware = (async (
  request: NextRequest,
  event: Pick<NextFetchEvent, 'waitUntil'>,
) => {
  const decision = await checkRateLimit(request);
  if (decision.pending) event.waitUntil(decision.pending);
  const requestHeaders = new Headers(request.headers);
  if (request.nextUrl.pathname.startsWith('/proxy/')) {
    const cookie = requestHeaders
      .get('cookie')
      ?.split(';')
      .filter((part) => !part.trim().startsWith('ai_authUser='))
      .join(';');
    if (cookie) requestHeaders.set('cookie', cookie);
    else requestHeaders.delete('cookie');
  }
  if (
    request.nextUrl.pathname ===
    '/proxy/settings.svc.halowaypoint.com/spartan-token'
  ) {
    requestHeaders.set(
      'user-agent',
      'HaloWaypoint/2021112313511900 CFNetwork/1327.0.4 Darwin/21.2.0',
    );
    requestHeaders.delete('origin');
  }
  const response =
    decision.outcome === 'blocked'
      ? NextResponse.json(
          {
            error: 'Too many requests',
            message:
              'You have reached a request limit on the shared Halo Query instance. Wait for the Retry-After period before trying again. For bulk or automated access, run Halo Query locally or host your own instance using the source and setup instructions at https://github.com/GravlLift/halo-query. Upstream Halo and Xbox API limits still apply to self-hosted instances.',
            repository: 'https://github.com/GravlLift/halo-query',
            retryAfter: decision.retryAfter,
          },
          {
            status: 429,
            headers: {
              'Retry-After': String(decision.retryAfter),
              'Cache-Control': 'private, no-store',
            },
          },
        )
      : NextResponse.next({ request: { headers: requestHeaders } });
  if (decision.outcome !== 'bypass') {
    response.headers.set('X-HaloQuery-RateLimit-Mode', decision.mode);
    response.headers.set('X-HaloQuery-RateLimit-Outcome', decision.outcome);
    if (decision.bucket)
      response.headers.set('X-HaloQuery-RateLimit-Bucket', decision.bucket);
    if (decision.limit !== undefined)
      response.headers.set('X-RateLimit-Limit', String(decision.limit));
    if (decision.remaining !== undefined)
      response.headers.set('X-RateLimit-Remaining', String(decision.remaining));
    if (decision.reset !== undefined)
      response.headers.set('X-RateLimit-Reset', String(decision.reset));
  }
  return response;
}) satisfies NextMiddleware;
