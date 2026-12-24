import {
  NextResponse,
  type NextMiddleware,
  type NextRequest,
} from 'next/server';

export const config = {
  matcher: '/((?!_next/static|_next/image|healthz).*)',
};

export const middleware = (async (
  request: NextRequest,
) => {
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
  return NextResponse.next({ request: { headers: requestHeaders } });
}) satisfies NextMiddleware;
