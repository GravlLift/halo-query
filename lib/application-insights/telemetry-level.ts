export enum TelemetryLevel {
  None = 0,
  Local = 1,
  FailuresOnly = 2,
  All = 3,
  Sampled = 4,
}

export const telemetryLevel: TelemetryLevel = process.env
  .NEXT_PUBLIC_TELEMETRY_LEVEL
  ? +process.env.NEXT_PUBLIC_TELEMETRY_LEVEL
  : TelemetryLevel.None;

const configuredSampleRate = Number(
  process.env.NEXT_PUBLIC_TELEMETRY_SUCCESS_SAMPLE_RATE || '0.1',
);

export const successSampleRate =
  Number.isFinite(configuredSampleRate) &&
  configuredSampleRate >= 0 &&
  configuredSampleRate <= 1
    ? configuredSampleRate
    : 0.1;
