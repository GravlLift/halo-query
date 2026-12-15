import Match from '../../../components/match/match';
import { TelemetryErrorBoundary } from '../../../components/telemetry-error-boundary';

/* eslint-disable-next-line */
export interface MatchPageProps {
  params: Promise<{
    matchId: string;
  }>;
  searchParams: Promise<{
    gamertag: string | string[] | undefined;
    filters: string | undefined;
  }>;
}

export default async function MatchPage(props: MatchPageProps) {
  return (
    <TelemetryErrorBoundary>
      <Match
        matchId={(await props.params).matchId}
        filters={(await props.searchParams).filters}
      />
    </TelemetryErrorBoundary>
  );
}
