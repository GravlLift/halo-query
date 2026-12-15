import { act, Component, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { appInsights } from '../lib/application-insights/client';
import {
  sanitizeComponentStack,
  TelemetryErrorBoundary,
} from './telemetry-error-boundary';

jest.mock('next/navigation', () => ({
  usePathname: () => '/matches',
  unstable_rethrow: jest.requireActual(
    'next/dist/client/components/unstable-rethrow.browser',
  ).unstable_rethrow,
}));
jest.mock('../lib/application-insights/client', () => ({
  appInsights: { trackException: jest.fn() },
}));
jest.mock('../lib/unload', () => ({ isUnloading: false }));
jest.mock('../app/error', () => ({
  __esModule: true,
  default: ({
    reset,
    reportError,
  }: {
    reset: () => void;
    reportError: boolean;
  }) => <button onClick={reset}>Retry {String(reportError)}</button>,
}));

beforeEach(() => jest.mocked(appInsights.trackException).mockClear());

it('records the React component stack and displays the existing fallback', () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    value: true,
    configurable: true,
  });
  const consoleError = jest
    .spyOn(console, 'error')
    .mockImplementation(() => {});
  let shouldThrow = true;
  function BrokenPage(): JSX.Element {
    if (shouldThrow) throw new Error('render failed');
    return <span>Recovered</span>;
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() =>
    root.render(
      <TelemetryErrorBoundary>
        <BrokenPage />
      </TelemetryErrorBoundary>,
    ),
  );
  expect(appInsights.trackException).toHaveBeenCalledTimes(1);
  expect(appInsights.trackException).toHaveBeenCalledWith({
    exception: expect.objectContaining({ message: 'render failed' }),
    properties: { componentStack: expect.stringContaining('BrokenPage') },
  });
  expect(container.textContent).toBe('Retry false');
  shouldThrow = false;
  act(() => container.querySelector('button')?.click());
  expect(container.textContent).toBe('Recovered');
  expect(appInsights.trackException).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
  consoleError.mockRestore();
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('retains component names and bundle locations without page URLs or query strings', () => {
  const result = sanitizeComponentStack(
    '\n    at Page (https://example.com/_next/static/chunks/app.js?token=secret:4:5)\n    at Private (/players/private?code=secret)',
  );
  expect(result).toBe(
    '    at Page (/_next/static/chunks/app.js:4:5)\n    at Private',
  );
  expect(result).not.toContain('secret');
  expect(result).not.toContain('/players/');
});

it('passes Next.js navigation signals to the enclosing boundary', () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', {
    value: true,
    configurable: true,
  });
  const consoleError = jest
    .spyOn(console, 'error')
    .mockImplementation(() => {});
  const redirect = Object.assign(new Error('redirect'), {
    digest: 'NEXT_REDIRECT;push;/target;307;',
  });
  function Redirecting(): JSX.Element {
    throw redirect;
  }
  class RouterBoundary extends Component<
    { children: ReactNode },
    { caught: boolean }
  > {
    state = { caught: false };
    static getDerivedStateFromError() {
      return { caught: true };
    }
    render() {
      return this.state.caught ? (
        <span>Router handled</span>
      ) : (
        this.props.children
      );
    }
  }
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() =>
    root.render(
      <RouterBoundary>
        <TelemetryErrorBoundary>
          <Redirecting />
        </TelemetryErrorBoundary>
      </RouterBoundary>,
    ),
  );
  expect(container.textContent).toBe('Router handled');
  expect(appInsights.trackException).not.toHaveBeenCalled();
  act(() => root.unmount());
  consoleError.mockRestore();
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
