export type HydrationDiagnostic = {
  timestamp: number;
  message: string;
  route: string;
  hasFilters: boolean;
  columns: string;
  pageSize: string;
  viewportWidth: number;
  viewportHeight: number;
  matchesSignature: string;
};

export function isHydrationMismatchMessage(message: string): boolean {
  return /(?:Minified React error #(?:418|419|423|425)|hydration|did not match|Text content did not match|server HTML)/i.test(
    message,
  );
}

export function hashDiagnosticValue(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function flushHydrationDiagnostics(
  diagnostics: HydrationDiagnostic[],
  trackException: (error: Error, properties: Record<string, string>) => void,
): number {
  for (const diagnostic of diagnostics) {
    trackException(new Error('React hydration mismatch'), {
      'hydration.kind': 'react-hydration-mismatch',
      'hydration.route': diagnostic.route,
      'hydration.has_filters': String(diagnostic.hasFilters),
      'hydration.columns': diagnostic.columns,
      'hydration.page_size': diagnostic.pageSize,
      'hydration.viewport_width': String(diagnostic.viewportWidth),
      'hydration.viewport_height': String(diagnostic.viewportHeight),
      'hydration.matches_signature': diagnostic.matchesSignature,
      'hydration.message': diagnostic.message.slice(0, 1500),
    });
  }
  return diagnostics.length;
}

export function matchesHydrationSignature(input: {
  gamertagCount: number;
  page: number;
  hasFilters: boolean;
  columns: bigint | string;
  pageSize: number | undefined;
}): string {
  return hashDiagnosticValue(
    JSON.stringify({
      gamertagCount: input.gamertagCount,
      page: input.page,
      hasFilters: input.hasFilters,
      columns: input.columns.toString(),
      pageSize: input.pageSize ?? null,
    }),
  );
}
