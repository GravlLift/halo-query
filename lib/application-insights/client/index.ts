import { ReactPlugin } from '@microsoft/applicationinsights-react-js';
import { ApplicationInsights } from '@microsoft/applicationinsights-web';
import { config } from '../config';
import {
  successSampleRate,
  TelemetryLevel,
  telemetryLevel,
} from '../telemetry-level';
import { breadcrumbs } from './breadcrumbs';

declare global {
  const WorkerGlobalScope: { new (): unknown } | undefined;
}

function safeEval(predicate: () => boolean): boolean {
  try {
    return predicate();
  } catch {
    return false;
  }
}

function sanitizeCallbackUrl(value: string): string {
  try {
    if (new URL(value, 'https://localhost').pathname === '/oauth2/callback') {
      const parameterStart = value.search(/[?#]/);
      return parameterStart === -1 ? value : value.slice(0, parameterStart);
    }
  } catch {}
  return value;
}

export let appInsights: ApplicationInsights;
if (config.connectionString) {
  const isWorkerProcess =
    typeof WorkerGlobalScope !== 'undefined' &&
    self instanceof WorkerGlobalScope;
  const defaultBrowserHistory = {
    url: '/',
    location: { pathname: '' as string | undefined },
    listen: () => {},
    state: undefined as { url: string } | undefined,
  };

  let browserHistory: typeof defaultBrowserHistory;
  if (!isWorkerProcess && typeof window !== 'undefined') {
    browserHistory = { ...defaultBrowserHistory, ...window.history };
    browserHistory.location.pathname = browserHistory?.state?.url;
  } else {
    browserHistory = { ...defaultBrowserHistory };
  }
  const reactPlugin = new ReactPlugin();
  const sampleSuccesses = Math.random() < successSampleRate;
  const _appInsights = new ApplicationInsights({
    config: {
      disableTelemetry:
        !isWorkerProcess &&
        (typeof window === 'undefined' ||
          window.location.hostname === 'localhost'),
      connectionString: config.connectionString,
      extensions: [reactPlugin],
      enableAutoRouteTracking: false,
      extensionConfig: {
        [reactPlugin.identifier]: { history: browserHistory },
      },
      maxAjaxCallsPerView: -1,
      maxBatchInterval: safeEval(() => window.location.hostname === 'localhost')
        ? 0
        : undefined,
      enableDebug: safeEval(() => window.location.hostname === 'localhost'),
    },
  });
  _appInsights.addDependencyInitializer((envelope) => {
    breadcrumbs.dependency(
      envelope.item.name,
      envelope.item.responseCode,
      envelope.item.target,
    );
    if (!envelope.item.success) {
      envelope.item.properties = {
        ...envelope.item.properties,
        breadcrumbs: breadcrumbs.snapshot(),
      };
    }
    switch (telemetryLevel) {
      case TelemetryLevel.None:
        return false;
      case TelemetryLevel.Local:
        if (!safeEval(() => window.location.hostname === 'localhost')) {
          return false;
        }
        break;
      case TelemetryLevel.Sampled:
        if (envelope.item.success && !sampleSuccesses) return false;
        if (+envelope.item.responseCode === 404 && envelope.item.target) {
          try {
            const path = new URL(envelope.item.target).pathname;
            if (
              /\/matches\/[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/skill$/.test(
                path,
              ) ||
              /\/playlist\/[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/csrs$/.test(
                path,
              )
            )
              return false;
          } catch {}
        }
        break;
      case TelemetryLevel.FailuresOnly: {
        // Ignore successful telemetry and matches/skill 404s
        if (envelope.item.success) {
          return false;
        } else {
          if (+envelope.item.responseCode === 404 && envelope.item.target) {
            try {
              const targetUrl = new URL(envelope.item.target);
              if (
                /\/matches\/[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/skill$/.test(
                  targetUrl.pathname,
                ) ||
                /playlist\/[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\/csrs/.test(
                  targetUrl.pathname,
                )
              ) {
                // 404s for skill data are expected
                return false;
              }
            } catch {
              // Invalid URLs should be processed as per usual
            }
          }
        }
        break;
      }
    }
    return true;
  });
  _appInsights.addTelemetryInitializer((item) => {
    if (item.ext?.trace?.name) {
      item.ext.trace.name = sanitizeCallbackUrl(item.ext.trace.name);
    }
    if (item.baseType === 'PageviewData' && item.baseData) {
      if (typeof item.baseData.uri === 'string') {
        item.baseData.uri = sanitizeCallbackUrl(item.baseData.uri);
      }
      if (typeof item.baseData.refUri === 'string') {
        item.baseData.refUri = sanitizeCallbackUrl(item.baseData.refUri);
      }
      if (typeof item.baseData.name === 'string') {
        item.baseData.name = sanitizeCallbackUrl(item.baseData.name);
      }
    }
    item.data = {
      ...item.data,
      'deployment.platform': config.platform,
      'service.version': config.release,
    };
    if (telemetryLevel === TelemetryLevel.Sampled) {
      item.data['telemetry.success_sample_rate'] = successSampleRate;
    }
    if (item.baseType === 'ExceptionData') {
      item.data.breadcrumbs = breadcrumbs.snapshot();
    } else if (
      item.baseType === 'EventData' &&
      typeof item.baseData?.name === 'string'
    ) {
      breadcrumbs.action(item.baseData.name);
    }
    if (
      telemetryLevel === TelemetryLevel.Sampled &&
      !sampleSuccesses &&
      item.baseType === 'EventData' &&
      item.baseData?.name !== 'WaypointThrottled' &&
      item.baseData?.name !== 'WaypointRecovered'
    )
      return false;
  });
  if (isWorkerProcess || typeof window !== 'undefined') {
    _appInsights.loadAppInsights();
  }
  appInsights = _appInsights;
} else {
  // Create a no-op appInsights instance
  appInsights = new Proxy({} as ApplicationInsights, {
    get: (_target, _prop) => {
      return () => {};
    },
  });
}
