export const config = {
  connectionString:
    process.env['NEXT_PUBLIC_APPLICATIONINSIGHTS_CONNECTION_STRING'] ?? '',
  platform: process.env.NEXT_PUBLIC_TELEMETRY_PLATFORM || 'unknown',
  release: process.env.NEXT_PUBLIC_TELEMETRY_RELEASE || 'unknown',
};
