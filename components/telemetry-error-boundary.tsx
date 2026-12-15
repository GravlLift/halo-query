'use client';

import { unstable_rethrow, usePathname } from 'next/navigation';
import { Component, ErrorInfo, ReactNode } from 'react';
import ErrorPage from '../app/error';
import { appInsights } from '../lib/application-insights/client';
import { isUnloading } from '../lib/unload';

export function sanitizeComponentStack(
  stack: string | null | undefined,
): string {
  return (stack ?? '')
    .split('\n')
    .flatMap((line) => {
      const component = line.match(/^\s*at\s+([\w.$<>-]+)/)?.[1];
      if (!component) return [];
      const frame = line.match(
        /(\/_next\/static\/[\w./%-]+\.js)(?:\?[^\s):#]*)?:(\d+):(\d+)/,
      );
      return [
        `    at ${component}${frame ? ` (${frame[1]}:${frame[2]}:${frame[3]})` : ''}`,
      ];
    })
    .join('\n')
    .slice(0, 4096);
}

class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    unstable_rethrow(error);
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (!isUnloading) {
      appInsights.trackException({
        exception: error,
        properties: {
          componentStack: sanitizeComponentStack(info.componentStack),
        },
      });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <ErrorPage
          error={this.state.error}
          reset={() => this.setState({ error: null })}
          reportError={false}
        />
      );
    }
    return this.props.children;
  }
}

export function TelemetryErrorBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return <ErrorBoundary key={pathname}>{children}</ErrorBoundary>;
}
