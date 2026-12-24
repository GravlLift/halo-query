import { useAzureMonitor } from '@azure/monitor-opentelemetry';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import * as appInsights from 'applicationinsights';
import { TelemetryLevelProcessor } from './telemetry-level-processor';
import { config } from '../config';
import { httpRequestAttribution } from './request-attribution';

// Ensure initialization runs only once per Node.js process (dev HMR safe)
const globalKey = '__azureMonitorInitialized__';
const g = globalThis as unknown as Record<string, unknown>;

if (config.connectionString && !g[globalKey]) {
  const resourceAttributes = [
    process.env.OTEL_RESOURCE_ATTRIBUTES,
    `service.name=${encodeURIComponent(`halo-query-${config.platform}`)}`,
    `deployment.platform=${encodeURIComponent(config.platform)}`,
    `service.version=${encodeURIComponent(config.release)}`,
  ]
    .filter(Boolean)
    .join(',');
  process.env.OTEL_RESOURCE_ATTRIBUTES = resourceAttributes;

  // eslint-disable-next-line react-hooks/rules-of-hooks
  useAzureMonitor({
    azureMonitorExporterOptions: {
      connectionString: config.connectionString,
    },
    tracesPerSecond: 0,
    samplingRatio: 1,
    spanProcessors: [new TelemetryLevelProcessor()],
    instrumentationOptions: {
      http: httpRequestAttribution,
      azureSdk: { enabled: true },
    },
    enableLiveMetrics: true,
    enableStandardMetrics: true,
  });

  registerInstrumentations({
    instrumentations: [new UndiciInstrumentation()],
  });

  const client = new appInsights.TelemetryClient(config.connectionString, {
    useGlobalProviders: false,
  });
  // Prefer connection string if provided
  if (config.connectionString) {
    client.config.connectionString = config.connectionString;
  }
  client.commonProperties['deployment.platform'] = config.platform;
  client.commonProperties['service.version'] = config.release;

  // Expose globally so subsequent HMR reloads reuse the same client
  (g as any).__appInsightsClient__ = client;
  g[globalKey] = true;
}

// Export a stable client reference for route handlers
export const defaultClient: appInsights.TelemetryClient =
  ((globalThis as any).__appInsightsClient__ as appInsights.TelemetryClient) ??
  new appInsights.TelemetryClient(undefined, { useGlobalProviders: false });
