import { Metadata } from 'next';
import NextTopLoader from 'nextjs-toploader';
import './global.css';
import { LayoutClient } from './layout-client';
import { Providers } from './providers';
export const metadata: Metadata = {
  title: 'Halo Query',
  robots: { index: true },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function () {
  var key = '__haloHydrationDiagnostics';
  window[key] = window[key] || [];
  function routeCategory(pathname) {
    if (pathname === '/') return 'home';
    if (/^\\/matches\\/[^/]+\\/?$/.test(pathname)) return 'match-detail';
    if (/^\\/matches\\/?$/.test(pathname)) return 'matches';
    if (/^\\/players\\/[^/]+\\/?$/.test(pathname)) return 'player';
    if (/^\\/leaderboard\\/?$/.test(pathname)) return 'leaderboard';
    return 'other';
  }
  function capture(text) {
    if (!/(Minified React error #(418|419|423|425)|hydration|did not match|Text content did not match|server HTML)/i.test(text)) return;
    var search = new URLSearchParams(location.search);
    var marker = document.querySelector('[data-halo-matches-config]');
    window[key].push({
      timestamp: Date.now(),
      message: text.slice(0, 1500),
      route: routeCategory(location.pathname),
      hasFilters: search.has('filters'),
      columns: search.get('columns') || 'Default',
      pageSize: search.get('pageSize') || 'default',
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      matchesSignature: marker ? marker.getAttribute('data-halo-matches-config') : ''
    });
    if (window[key].length > 10) window[key].shift();
  }
  var originalError = console.error;
  console.error = function () {
    var text = Array.prototype.map.call(arguments, function (value) {
      if (value instanceof Error) return value.name + ': ' + value.message;
      return String(value);
    }).join(' ');
    capture(text);
    return originalError.apply(console, arguments);
  };
  window.addEventListener('error', function (event) {
    capture(event && event.message ? String(event.message) : '');
  });
})();`,
          }}
        />
      </head>
      <body>
        <NextTopLoader showSpinner={false} />
        <Providers>
          <LayoutClient>{children}</LayoutClient>
        </Providers>
      </body>
    </html>
  );
}
