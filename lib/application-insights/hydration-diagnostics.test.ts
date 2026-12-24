import {
  flushHydrationDiagnostics,
  hashDiagnosticValue,
  isHydrationMismatchMessage,
  matchesHydrationSignature,
} from './hydration-diagnostics';

it('recognizes React hydration mismatch messages only', () => {
  expect(isHydrationMismatchMessage('Minified React error #418')).toBe(true);
  expect(isHydrationMismatchMessage('Text content did not match')).toBe(true);
  expect(isHydrationMismatchMessage('Network request failed')).toBe(false);
});

it('creates stable non-sensitive matches signatures', () => {
  const signature = matchesHydrationSignature({
    gamertagCount: 1,
    page: 1,
    hasFilters: true,
    columns: 1n,
    pageSize: 100,
  });
  expect(signature).toMatch(/^[0-9a-f]{8}$/);
  expect(signature).toBe(
    matchesHydrationSignature({
      gamertagCount: 1,
      page: 1,
      hasFilters: true,
      columns: '1',
      pageSize: 100,
    }),
  );
  expect(hashDiagnosticValue('')).not.toBe(hashDiagnosticValue('different'));
});

it('flushes only sanitized hydration context', () => {
  const tracked: Array<{ error: Error; properties: Record<string, string> }> =
    [];
  const count = flushHydrationDiagnostics(
    [
      {
        timestamp: 123,
        message: 'Hydration failed',
        route: 'matches',
        hasFilters: true,
        columns: '1',
        pageSize: '100',
        viewportWidth: 1440,
        viewportHeight: 900,
        matchesSignature: 'abcd1234',
      },
    ],
    (error, properties) => tracked.push({ error, properties }),
  );
  expect(count).toBe(1);
  expect(tracked[0].error.message).toBe('React hydration mismatch');
  expect(tracked[0].properties).toMatchObject({
    'hydration.route': 'matches',
    'hydration.columns': '1',
    'hydration.matches_signature': 'abcd1234',
  });
  expect(JSON.stringify(tracked)).not.toContain('SimonSnipess');
});
