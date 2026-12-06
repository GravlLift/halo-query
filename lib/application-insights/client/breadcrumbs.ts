type Breadcrumb = {
  time: number;
  kind: 'route' | 'action' | 'dependency';
  detail: string;
  status?: number;
  category?: string;
};

const maxBreadcrumbs = 30;
const maxAgeMs = 10 * 60 * 1000;
const actions = new Set([
  'InteractionRequiredModalOpened',
  'UserLogout',
  'UnexpectedAbortSignalReason',
  'MatchesQueryStarted',
]);

export class BreadcrumbBuffer {
  private entries: Breadcrumb[] = [];

  private add(entry: Breadcrumb) {
    this.entries = this.entries.filter(
      (previous) => entry.time - previous.time <= maxAgeMs,
    );
    this.entries.push(entry);
    if (this.entries.length > maxBreadcrumbs) this.entries.shift();
  }

  route(pathname: string) {
    let route = 'other';
    if (pathname === '/') route = 'home';
    else if (/^\/matches\/[^/]+\/?$/.test(pathname)) route = 'match-detail';
    else if (/^\/matches\/?$/.test(pathname)) route = 'matches';
    else if (/^\/players\/[^/]+\/?$/.test(pathname)) route = 'player';
    else if (/^\/leaderboard\/?$/.test(pathname)) route = 'leaderboard';
    else if (/^\/bulk-esr\/?$/.test(pathname)) route = 'bulk-esr';
    this.add({ time: Date.now(), kind: 'route', detail: route });
  }

  action(name: string) {
    if (actions.has(name)) {
      this.add({ time: Date.now(), kind: 'action', detail: name });
    }
  }

  dependency(
    name: string | undefined,
    responseCode: number | string,
    target?: string,
  ) {
    const method =
      name
        ?.match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/i)?.[1]
        ?.toUpperCase() ?? 'OTHER';
    const status = Number(responseCode);
    let category = 'other';
    try {
      const path = new URL(
        target ?? '',
        'https://example.invalid',
      ).pathname.toLowerCase();
      if (
        /\/(auth|authorize|login)(\/|$)/.test(path) ||
        path.includes('.auth.')
      )
        category = 'authentication';
      else if (/\/matches\/[^/]+\/skill\/?$/.test(path))
        category = 'match-skill';
      else if (/\/matches(\/|$)/.test(path)) category = 'matches';
      else if (/\/(csrs|playlist)(\/|$)/.test(path)) category = 'ranking';
      else if (/\/users(\/|$)/.test(path)) category = 'player';
    } catch {}
    this.add({
      time: Date.now(),
      kind: 'dependency',
      detail: method,
      category,
      ...(Number.isInteger(status) && status >= 0 && status <= 599
        ? { status }
        : {}),
    });
  }

  snapshot(): string {
    const now = Date.now();
    this.entries = this.entries.filter((entry) => now - entry.time <= maxAgeMs);
    return JSON.stringify(this.entries);
  }
}

export const breadcrumbs = new BreadcrumbBuffer();
