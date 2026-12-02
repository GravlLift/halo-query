import {
  Field,
  HStack,
  IconButton,
  Input,
  Progress,
  Stack,
  Text,
} from '@chakra-ui/react';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  type MediaConfiguration,
  parseMediaConfiguration,
  resolveMediaSources,
} from './media-configuration';
import type { MediaSource } from './media-source-picker';
import {
  isMediaBundle,
  type MediaImportProgress,
  readMediaBundle,
} from './media-bundle';

export function MediaConfigurationImport({
  file,
  matchId,
  files,
  onImport,
  onCancel,
  onError,
}: {
  file: File;
  matchId: string;
  files: File[];
  onImport: (configuration: MediaConfiguration, sources: MediaSource[]) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [configuration, setConfiguration] = useState<MediaConfiguration>();
  const [sources, setSources] = useState<(MediaSource | undefined)[]>([]);
  const [error, setError] = useState<string>();
  const [reading, setReading] = useState(true);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onImportRef = useRef(onImport);
  onImportRef.current = onImport;
  const applied = useRef(false);
  const [progress, setProgress] = useState<MediaImportProgress>({
    completedBytes: 0,
    totalBytes: 0,
    sourceName: '',
  });
  const bundle = isMediaBundle(file);
  useEffect(() => {
    if (reading || !configuration || applied.current) return;
    const readySources = sources.filter((source) => source !== undefined);
    if (readySources.length !== configuration.items.length) return;
    applied.current = true;
    onImportRef.current(configuration, readySources);
  }, [configuration, sources, reading]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setError(undefined);
    applied.current = false;
    setConfiguration(undefined);
    setSources([]);
    setReading(true);
    setProgress({ completedBytes: 0, totalBytes: 0, sourceName: '' });
    let lastProgressAt = 0;
    void (async () => {
      try {
        if (bundle) {
          const restored = await readMediaBundle(
            file,
            matchId,
            controller.signal,
            (next) => {
              if (cancelled) return;
              const now = performance.now();
              if (
                next.completedBytes === 0 ||
                next.completedBytes === next.totalBytes ||
                now - lastProgressAt >= 100
              ) {
                lastProgressAt = now;
                setProgress(next);
              }
            },
          );
          if (!cancelled) {
            setConfiguration(restored.configuration);
            setSources(restored.sources);
          }
          return;
        }
        if (file.size > 1024 * 1024)
          throw new Error('Configuration file must be smaller than 1 MB.');
        const next = parseMediaConfiguration(await file.text(), matchId);
        if (!cancelled) {
          setConfiguration(next);
          setSources(resolveMediaSources(next, files));
        }
      } catch (error: unknown) {
        if (!cancelled)
          onErrorRef.current(
            error instanceof Error
              ? error.message
              : 'Unable to read configuration.',
          );
      } finally {
        if (!cancelled) setReading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [file, files, matchId, bundle]);
  return (
    <Stack gap={4}>
      {reading && (
        <HStack gap={3} align="center" minW={0}>
          <Progress.Root
            aria-label="Media import progress"
            value={
              progress.totalBytes > 0
                ? (progress.completedBytes / progress.totalBytes) * 100
                : null
            }
            flex={1}
            minW={0}
            size="sm"
          >
            <HStack justify="space-between" fontSize="sm">
              <Progress.Label>
                {progress.totalBytes > 0
                  ? 'Importing'
                  : 'Reading configuration'}
              </Progress.Label>
              {progress.totalBytes > 0 && <Progress.ValueText />}
            </HStack>
            <Progress.Track>
              <Progress.Range />
            </Progress.Track>
            {progress.totalBytes > 0 && (
              <Text fontSize="xs" color="fg.muted">
                {(progress.completedBytes / 1024 ** 2).toFixed(1)} /{' '}
                {(progress.totalBytes / 1024 ** 2).toFixed(1)} MB
              </Text>
            )}
            <Text
              fontSize="xs"
              color="fg.muted"
              truncate
              title={progress.sourceName || file.name}
            >
              {progress.sourceName || file.name}
            </Text>
          </Progress.Root>
          <IconButton
            aria-label="Cancel media import"
            title="Cancel media import"
            variant="ghost"
            onClick={onCancel}
          >
            <X size={18} />
          </IconButton>
        </HStack>
      )}
      {configuration?.items.map(
        ({ source }, index) =>
          source.kind === 'file' &&
          !bundle && (
            <Field.Root key={index}>
              <Field.Label overflowWrap="anywhere">{source.name}</Field.Label>
              <Input
                type="file"
                accept="audio/*,video/*,.mkv,.flac,.opus,.oga"
                aria-label={`Recording ${source.name}`}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (!file) return;
                  if (file.name !== source.name || file.size !== source.size) {
                    setError(`Select the original recording: ${source.name}.`);
                    event.currentTarget.value = '';
                    return;
                  }
                  setError(undefined);
                  setSources((current) =>
                    current.map((existing, position) =>
                      position === index ? { kind: 'file', file } : existing,
                    ),
                  );
                }}
              />
              <Text fontSize="xs" color="fg.muted">
                {sources[index] ? 'Recording linked' : 'Recording required'}
              </Text>
            </Field.Root>
          ),
      )}
      {error && (
        <Text role="alert" color="red.500" overflowWrap="anywhere">
          {error}
        </Text>
      )}
    </Stack>
  );
}
