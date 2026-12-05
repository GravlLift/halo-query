import {
  Box,
  Button,
  createListCollection,
  Field,
  Fieldset,
  Flex,
  HoverCard,
  HStack,
  IconButton,
  Portal,
  Select,
  Slider,
} from '@chakra-ui/react';
import { ProgressiveMatch } from '@gravllift/halo-helpers';
import { Download, Volume2, Volume1, VolumeX } from 'lucide-react';
import { type MutableRefObject, useEffect, useRef, useState } from 'react';
import type { ITimingObject } from 'timing-object';
import { MediaItem } from './media-item';
import { MediaSourceDialog } from './media-source-dialog';
import { type MediaSource, mediaSourceLabel } from './media-source-picker';
import {
  type MediaConfiguration,
  saveMediaSource,
} from './media-configuration';
import {
  createMediaBundle,
  streamMediaBundle,
  type MediaExportProgress,
} from './media-bundle';
import { toaster } from '../../ui/toaster';
import { prepareMediaForExport } from './media-trim';
import { DateTime } from 'luxon';
import { mediaExportStore } from './media-export-store';

interface Item {
  id: number;
  source: MediaSource;
  initialOffsetSec?: number;
  offsetSec?: number;
  onOffsetChange: (offset: number) => void;
}

export interface MediaPanelProps {
  clock: MutableRefObject<number>;
  timeMs: number;
  playing: boolean;
  speed: number;
  waiting: boolean;
  aligning: boolean;
  onAligningChange: (aligning: boolean) => void;
  match: ProgressiveMatch;
  matchDurationMs: number;
}

export function MediaPanel({
  aligning,
  onAligningChange,
  match,
  ...itemProps
}: MediaPanelProps) {
  const [timingObject, setTimingObject] = useState<ITimingObject>();
  const nextId = useRef(0);
  const draggedId = useRef<number>();
  const [items, setItems] = useState<Item[]>([]);
  const [audibleIds, setAudibleIds] = useState<number[]>([]);
  const previousItemCount = useRef(0);
  const [volume, setVolume] = useState(1);
  const unmutedVolume = useRef(1);
  const [adding, setAdding] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[]>();
  const [exporting, setExporting] = useState(false);
  const exportKey = JSON.stringify({
    matchId: match.MatchId,
    matchDurationMs: itemProps.matchDurationMs,
    volume,
    items: items.map((item) => ({
      id: item.id,
      offsetSec: item.offsetSec,
      audible: audibleIds.includes(item.id),
    })),
  });
  const exportCache = useRef<{ key: string; blob: Blob }>();
  const exportRevision = useRef({ key: exportKey, version: 0 });
  if (exportRevision.current.key !== exportKey) {
    exportRevision.current = {
      key: exportKey,
      version: exportRevision.current.version + 1,
    };
    exportCache.current = undefined;
  }
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      exportCache.current = undefined;
    };
  }, []);
  const createItem = (source: MediaSource, offsetSec?: number): Item => {
    const id = nextId.current++;
    return {
      id,
      source,
      initialOffsetSec: offsetSec,
      offsetSec,
      onOffsetChange: (next) =>
        setItems((current) => {
          if (current.find((item) => item.id === id)?.offsetSec === next)
            return current;
          return current.map((item) =>
            item.id === id ? { ...item, offsetSec: next } : item,
          );
        }),
    };
  };

  const exportConfiguration = async () => {
    if (exporting) return;
    setExporting(true);
    const jobId = mediaExportStore.start(`${match.MatchId}.zip`);
    let lastProgressAt = 0;
    let url: string | undefined;
    let destination: WritableStream<Uint8Array> | undefined;
    let disposePrepared: (() => Promise<void>) | undefined;
    let selectingDestination = false;
    const revision = exportRevision.current.version;
    try {
      const configuration: MediaConfiguration = {
        version: 1,
        matchId: match.MatchId,
        volume,
        items: items.map((item) => {
          if (item.offsetSec === undefined)
            throw new Error(
              'Wait for media offsets to initialize before exporting.',
            );
          return {
            source: saveMediaSource(item.source),
            offsetSec: item.offsetSec,
            audible: audibleIds.includes(item.id),
          };
        }),
      };
      const onProgress = (progress: MediaExportProgress) => {
        const now = performance.now();
        if (
          progress.completedBytes === 0 ||
          progress.finalizing ||
          now - lastProgressAt >= 100
        ) {
          lastProgressAt = now;
          mediaExportStore.update(jobId, {
            stage: progress.finalizing ? 'finalizing' : 'exporting',
            completed: progress.completedBytes,
            total: progress.totalBytes,
          });
        }
      };
      const filename = `${DateTime.fromISO(match.MatchInfo.StartTime).toFormat(
        'yyyy-LL-dd HH:mm',
      )} - ${
        'PublicName' in match.MatchInfo.UgcGameVariant &&
        'PublicName' in match.MatchInfo.MapVariant
          ? `${match.MatchInfo.UgcGameVariant.PublicName} - ${match.MatchInfo.MapVariant.PublicName}`
          : match.MatchId
      }.zip`;
      mediaExportStore.update(jobId, { filename });
      const browser: Window & {
        showSaveFilePicker?: (options: {
          suggestedName: string;
          types: { description: string; accept: Record<string, string[]> }[];
        }) => Promise<{
          createWritable(): Promise<WritableStream<Uint8Array>>;
          getFile(): Promise<File>;
        }>;
      } = window;
      let savedHandle: { getFile(): Promise<File> } | undefined;
      if (
        !exportCache.current &&
        !(
          /\bCode\/[^ ]+/.test(navigator.userAgent) &&
          /\bElectron\/[^ ]+/.test(navigator.userAgent)
        ) &&
        typeof browser.showSaveFilePicker === 'function'
      ) {
        try {
          selectingDestination = true;
          const handle = await browser.showSaveFilePicker({
            suggestedName: filename,
            types: [
              {
                description: 'Halo Query media bundle',
                accept: { 'application/zip': ['.zip'] },
              },
            ],
          });
          selectingDestination = false;
          destination = await handle.createWritable();
          savedHandle = handle;
        } catch (error: unknown) {
          if (
            !(error instanceof Error) ||
            !['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(
              error.name,
            )
          )
            throw error;
          selectingDestination = false;
        }
      }
      let preparedConfiguration = configuration;
      let preparedSources = items.map((item) => item.source);
      if (!exportCache.current && itemProps.matchDurationMs > 0) {
        const warnings: string[] = [];
        let lastTrimProgressAt = 0;
        mediaExportStore.update(jobId, {
          stage: 'trimming',
          completed: 0,
          total: 0,
        });
        const prepared = await prepareMediaForExport(
          configuration,
          preparedSources,
          itemProps.matchDurationMs,
          (completed, total) => {
            const now = performance.now();
            if (
              completed === 0 ||
              completed >= total ||
              now - lastTrimProgressAt >= 100
            ) {
              lastTrimProgressAt = now;
              mediaExportStore.update(jobId, {
                stage: 'trimming',
                completed,
                total,
              });
            }
          },
          (warning) => warnings.push(warning),
        );
        preparedConfiguration = prepared.configuration;
        preparedSources = prepared.sources;
        disposePrepared = prepared.dispose;
        if (warnings.length > 0) mediaExportStore.update(jobId, { warnings });
        if (warnings.length > 0)
          toaster.create({
            type: 'warning',
            title: 'Media export notes',
            description: warnings.join(' '),
            duration: 15000,
            meta: { closable: true },
          });
      }
      if (destination) {
        mediaExportStore.update(jobId, {
          stage: 'exporting',
          completed: 0,
          total: 0,
        });
        await streamMediaBundle(
          preparedConfiguration,
          preparedSources,
          destination,
          onProgress,
        );
        await destination.close();
        mediaExportStore.update(jobId, { stage: 'complete', detail: 'Saved' });
        if (
          savedHandle &&
          mounted.current &&
          exportRevision.current.version === revision
        ) {
          try {
            const blob = await savedHandle.getFile();
            if (mounted.current && exportRevision.current.version === revision)
              exportCache.current = { key: exportKey, blob };
          } catch {
            toaster.create({
              type: 'warning',
              title: 'Export saved, but could not be cached',
              description: 'Exporting again will regenerate the bundle.',
              duration: 10000,
              meta: { closable: true },
            });
          }
        }
        return;
      }
      let blob =
        exportCache.current?.key === exportKey
          ? exportCache.current.blob
          : undefined;
      if (!blob) {
        mediaExportStore.update(jobId, {
          stage: 'exporting',
          completed: 0,
          total: 0,
        });
        blob = await createMediaBundle(
          preparedConfiguration,
          preparedSources,
          onProgress,
        );
        if (mounted.current && exportRevision.current.version === revision)
          exportCache.current = { key: exportKey, blob };
      }
      url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      mediaExportStore.update(jobId, {
        stage: 'complete',
        detail: 'Download started',
      });
    } catch (error: unknown) {
      if (destination) await destination.abort(error).catch(() => undefined);
      if (
        selectingDestination &&
        error instanceof Error &&
        error.name === 'AbortError'
      ) {
        mediaExportStore.update(jobId, { stage: 'cancelled' });
        return;
      }
      mediaExportStore.update(jobId, {
        stage: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
      toaster.create({
        type: 'error',
        title: 'Media export failed',
        description: error instanceof Error ? error.message : String(error),
        duration: 10000,
        meta: { closable: true },
      });
    } finally {
      await disposePrepared?.();
      setExporting(false);
      if (url) {
        const downloadUrl = url;
        setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      }
    }
  };

  useEffect(() => {
    let cancelled = false;
    void import('timing-object').then(({ TimingObject }) => {
      if (!cancelled) setTimingObject(new TimingObject());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!timingObject) return;
    const position = itemProps.clock.current / 1000;
    const velocity =
      itemProps.playing && !itemProps.waiting && !aligning
        ? itemProps.speed
        : 0;
    const current = timingObject.query();
    if (
      current.velocity !== velocity ||
      Math.abs(current.position - position) > (velocity === 0 ? 0.001 : 0.25)
    )
      void timingObject.update({ position, velocity });
  }, [
    timingObject,
    itemProps.clock,
    itemProps.timeMs,
    itemProps.playing,
    itemProps.waiting,
    itemProps.speed,
    aligning,
  ]);

  useEffect(() => {
    const wasEmpty = previousItemCount.current === 0;
    previousItemCount.current = items.length;
    setAudibleIds((current) => {
      if (wasEmpty && items.length > 0) return [items[0].id];
      const remaining = current.filter((id) =>
        items.some((item) => item.id === id),
      );
      return remaining.length === current.length ? current : remaining;
    });
  }, [items]);

  useEffect(() => {
    if (aligning && items.length === 0) onAligningChange(false);
  }, [aligning, items.length, onAligningChange]);

  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const audioSources = createListCollection({
    items: items.map((item) => ({
      label: mediaSourceLabel(item.source),
      value: String(item.id),
    })),
  });

  const moveItem = (id: number, targetId: number) => {
    setItems((current) => {
      const from = current.findIndex((item) => item.id === id);
      const to = current.findIndex((item) => item.id === targetId);
      if (from < 0 || to < 0 || from === to) return current;
      const next = [...current];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  return (
    <Flex direction="column" gap={2} h="100%" minH={0} pl={2}>
      <HStack gap={2} flexShrink={0} flexWrap="wrap" className="group">
        {(items.length > 0 || exporting) && (
          <>
            <Button
              variant={aligning ? 'solid' : undefined}
              colorPalette={aligning ? 'teal' : undefined}
              aria-pressed={aligning}
              disabled={items.length === 0}
              title="Pause the replay and scrub media directly to adjust offsets"
              onClick={() => onAligningChange(!aligning)}
            >
              {aligning ? 'Done aligning' : 'Manual Alignment'}
            </Button>
            <Flex flex={1} />
            <IconButton
              aria-label="Export media configuration"
              title="Export media configuration"
              disabled={
                exporting || items.some((item) => item.offsetSec === undefined)
              }
              onClick={() => void exportConfiguration()}
            >
              <Download size={16} />
            </IconButton>
          </>
        )}
        {items.length > 0 && (
          <HoverCard.Root
            size="lg"
            openDelay={0}
            closeDelay={700}
            positioning={{ placement: 'bottom-end', gutter: 0 }}
          >
            <HoverCard.Trigger asChild>
              <IconButton
                aria-label={volume === 0 ? 'Unmute media' : 'Mute media'}
                onClick={() => {
                  if (volume === 0) setVolume(unmutedVolume.current || 1);
                  else {
                    unmutedVolume.current = volume;
                    setVolume(0);
                  }
                }}
              >
                <VolumeIcon size={16} />
              </IconButton>
            </HoverCard.Trigger>
            <Portal>
              <HoverCard.Positioner>
                <HoverCard.Content>
                  <Fieldset.Root size="lg">
                    <Field.Root>
                      <Slider.Root
                        aria-label={['Media volume']}
                        w="full"
                        min={0}
                        max={1}
                        step={0.05}
                        value={[volume]}
                        onValueChange={({ value: [next] }) => setVolume(next)}
                      >
                        <Slider.Control>
                          <Slider.Track>
                            <Slider.Range bg="gray.400" />
                          </Slider.Track>
                          <Slider.Thumbs />
                        </Slider.Control>
                      </Slider.Root>
                    </Field.Root>
                    <Field.Root>
                      <Field.Label>Sources</Field.Label>
                      <Select.Root
                        multiple
                        closeOnSelect={false}
                        collection={audioSources}
                        value={audibleIds.map(String)}
                        onValueChange={({ value }) =>
                          setAudibleIds(value.map(Number))
                        }
                        positioning={{ strategy: 'fixed' }}
                      >
                        <Select.HiddenSelect />
                        <Select.Control>
                          <Select.Trigger aria-label="Audio source">
                            <Select.ValueText placeholder="No sources" />
                          </Select.Trigger>
                          <Select.IndicatorGroup>
                            <Select.Indicator />
                          </Select.IndicatorGroup>
                        </Select.Control>
                        <Select.Positioner>
                          <Select.Content>
                            {audioSources.items.map((item) => (
                              <Select.Item key={item.value} item={item}>
                                {item.label}
                                <Select.ItemIndicator />
                              </Select.Item>
                            ))}
                          </Select.Content>
                        </Select.Positioner>
                      </Select.Root>
                    </Field.Root>
                  </Fieldset.Root>
                </HoverCard.Content>
              </HoverCard.Positioner>
            </Portal>
          </HoverCard.Root>
        )}
      </HStack>
      <MediaSourceDialog
        open={adding}
        onOpenChange={(open) => {
          setAdding(open);
          if (!open) setDroppedFiles(undefined);
        }}
        initialFiles={droppedFiles}
        matchId={match.MatchId}
        files={items.flatMap(({ source }) =>
          source.kind === 'file' ? [source.file] : [],
        )}
        onImport={(configuration, sources) => {
          const next = sources.map((source, index) =>
            createItem(source, configuration.items[index].offsetSec),
          );
          previousItemCount.current = next.length;
          setItems(next);
          setAudibleIds(
            next
              .filter((_, index) => configuration.items[index].audible)
              .map((item) => item.id),
          );
          setVolume(configuration.volume);
          unmutedVolume.current = configuration.volume || 1;
          onAligningChange(false);
        }}
        onSelect={(source) => {
          const item = createItem(source);
          setItems((current) => [...current, item]);
        }}
      />
      <Flex direction="column" gap={2} flex={1} minH={0} overflowY="auto">
        {[...items]
          .sort((first, second) => first.id - second.id)
          .map((item) => (
            <Box
              key={item.id}
              style={{ order: items.indexOf(item) }}
              onDragOver={(event) => {
                if (draggedId.current !== undefined) event.preventDefault();
              }}
              onDrop={(event) => {
                if (draggedId.current === undefined) return;
                event.preventDefault();
                moveItem(draggedId.current, item.id);
                draggedId.current = undefined;
              }}
            >
              <MediaItem
                {...itemProps}
                timingObject={timingObject}
                source={item.source}
                initialOffsetSec={item.initialOffsetSec}
                onOffsetChange={item.onOffsetChange}
                matchId={match.MatchId}
                matchStartMs={Date.parse(match.MatchInfo.StartTime)}
                aligning={aligning}
                volume={audibleIds.includes(item.id) ? volume : 0}
                dragHandleProps={{
                  draggable: true,
                  onDragStart: (event) => {
                    draggedId.current = item.id;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(item.id));
                  },
                  onDragEnd: () => {
                    draggedId.current = undefined;
                  },
                  onKeyDown: (event) => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
                      return;
                    event.preventDefault();
                    const index = items.findIndex(
                      (existing) => existing.id === item.id,
                    );
                    const target =
                      items[index + (event.key === 'ArrowUp' ? -1 : 1)];
                    if (target) moveItem(item.id, target.id);
                  },
                }}
                onRemove={() =>
                  setItems((current) =>
                    current.filter((existing) => existing.id !== item.id),
                  )
                }
              />
            </Box>
          ))}
        <Button
          style={{ order: items.length }}
          aria-label="Add media"
          title="Add media or import a configuration"
          onClick={() => {
            setDroppedFiles(undefined);
            setAdding(true);
          }}
          onDragOver={(event) => {
            if (
              draggedId.current !== undefined ||
              !Array.from(event.dataTransfer.types).includes('Files')
            )
              return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'copy';
          }}
          onDrop={(event) => {
            if (
              draggedId.current !== undefined ||
              event.dataTransfer.files.length === 0
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            setDroppedFiles(Array.from(event.dataTransfer.files));
            setAdding(true);
          }}
        >
          Add Media
        </Button>
      </Flex>
    </Flex>
  );
}
