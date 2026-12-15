import {
  Box,
  Button,
  chakra,
  Flex,
  Grid,
  Slider,
  Spinner,
  NativeSelect,
  Splitter,
  Text,
  useBreakpointValue,
  useSplitter,
} from '@chakra-ui/react';
import { ProgressiveMatch } from '@gravllift/halo-helpers';
import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  Pause,
  Play,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { paintedBounds } from '@gravllift/halo-film-ui/view';
import { useApiClients } from '../../lib/contexts/api-client-contexts';
import { useLocalStorage } from '../../lib/hooks/local-storage';
import { useTeamPresets } from '../match/team-presets';
import MiniMap from './mini-map';
import { EventFeed } from './event-feed';
import { TeamPanel } from './team-panel';
import { LoadState, LoadedBackground } from './types';
import { createReplayDecoder } from './replay-decoder';
import { MediaPanel } from './media/media-panel';
import { AssetKind } from 'halo-infinite-api';
import { loadMapVariantBytes } from '../../lib/film/map-variant-assets';
import { loadMedalAssets, type MedalAssets } from '../../lib/medals';

const MEDIA_PANEL_ID = 'media';
const MEDIA_PANEL_DEFAULT_SIZE = 25;

/** Width of Chakra's default slider thumb, whose travel is excluded from the track. */
const THUMB_PX = 20;
const PLAYBACK_UI_INTERVAL_MS = 100;

function formatTime(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const SPEEDS = [0.25, 0.5, 0.75, 1, 2, 4, 8, 16];

export default function Replay({
  match,
  navigationSignal,
}: {
  match: ProgressiveMatch;
  navigationSignal?: AbortSignal;
}) {
  const { haloInfiniteClient } = useApiClients();
  const teamColors = useTeamPresets().map((t) => t.color);
  const [state, setState] = useState<LoadState>({ status: 'idle' });
  const [medalAssets, setMedalAssets] = useState<MedalAssets>();
  const hasMedals =
    state.status === 'ready' &&
    state.replay.eventFeed?.some((entry) => entry.medals?.length);
  useEffect(() => {
    if (!hasMedals) return;
    const controller = new AbortController();
    let imageUrl: string | undefined;
    loadMedalAssets(haloInfiniteClient, controller.signal)
      .then((assets) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(assets.imageUrl);
          return;
        }
        imageUrl = assets.imageUrl;
        setMedalAssets(assets);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          console.warn('Could not load medal icons', error);
      });
    return () => {
      controller.abort();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      setMedalAssets(undefined);
    };
  }, [haloInfiniteClient, hasMedals]);
  const [timeMs, setTimeMs] = useState(0);
  const timeRef = useRef(timeMs);
  const [filmEndMs, setFilmEndMs] = useState(0);
  const [pendingSeek, setPendingSeek] = useState<number>();
  const priorityRef = useRef<number>();
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [hover, setHover] = useState<{ px: number; timeMs: number }>();
  const compact =
    useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [feedVisible, setFeedVisible] = useState(!compact);
  const [cardsVisible, setCardsVisible] = useState(
    // If screen starts larger than xl, show cards by default
    useBreakpointValue({ base: false, xl: true }, { ssr: false }) ?? false,
  );
  const showCards = cardsVisible && !compact;
  const [leftPanel, setLeftPanel] = useState<HTMLDivElement | null>(null);
  const [rightPanel, setRightPanel] = useState<HTMLDivElement | null>(null);
  const [scoreboard, setScoreboard] = useState<HTMLDivElement | null>(null);
  const [aligning, setAligning] = useState(false);
  const [mediaHintDismissed, setMediaHintDismissed, mediaHintReady] =
    useLocalStorage('replay.mediaHintDismissed', false);
  const mediaPanelSizeRef = useRef(MEDIA_PANEL_DEFAULT_SIZE);
  const splitterPointerRef = useRef<{
    x: number;
    y: number;
    dragged: boolean;
  }>();
  const splitter = useSplitter({
    panels: [
      { id: 'replay', minSize: 40 },
      {
        id: MEDIA_PANEL_ID,
        collapsible: true,
        collapsedSize: 0,
        minSize: 15,
        maxSize: 60,
      },
    ],
    defaultSize: [100, 0],
    onResizeEnd: ({ size: [, mediaSize] }) => {
      if (mediaSize) mediaPanelSizeRef.current = mediaSize;
    },
  });
  const mediaCollapsed = splitter.isPanelCollapsed(MEDIA_PANEL_ID);
  useEffect(() => {
    if (compact && !mediaCollapsed) splitter.setSizes([100, 0]);
  }, [compact, mediaCollapsed, splitter]);
  const toggleMediaPanel = () =>
    splitter.setSizes(
      mediaCollapsed
        ? [100 - mediaPanelSizeRef.current, mediaPanelSizeRef.current]
        : [100, 0],
    );
  const abortRef = useRef<AbortController>();
  const useWorkerRef = useRef(true);
  const [background, setBackground] = useState<LoadedBackground>();
  const backgroundSpec =
    state.status === 'ready' ? state.replay.map.background : undefined;
  const imageName = backgroundSpec?.image;
  const minX = backgroundSpec?.minX;
  const maxX = backgroundSpec?.maxX;
  const minY = backgroundSpec?.minY;
  const maxY = backgroundSpec?.maxY;
  const xToYUnitRatio = backgroundSpec?.xToYUnitRatio;
  const points = useMemo(
    () => (state.status === 'ready' ? state.replay.at(timeMs) : []),
    [state, timeMs],
  );
  useEffect(() => {
    setBackground(undefined);
    if (
      imageName === undefined ||
      minX === undefined ||
      maxX === undefined ||
      minY === undefined ||
      maxY === undefined
    )
      return;
    const spec = { image: imageName, minX, maxX, minY, maxY, xToYUnitRatio };
    const image = new Image();
    image.onload = () =>
      setBackground({
        element: image,
        ...spec,
        content: paintedBounds(image, spec) ?? spec,
      });
    image.src = `/map-backgrounds/${imageName}`;
    return () => {
      image.onload = null;
    };
  }, [imageName, minX, maxX, minY, maxY, xToYUnitRatio]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!navigationSignal) return;
    const cleanup = () => {
      abortRef.current?.abort();
      priorityRef.current = undefined;
      setPendingSeek(undefined);
      setPlaying(false);
      setState({ status: 'idle' });
    };
    if (navigationSignal.aborted) cleanup();
    else navigationSignal.addEventListener('abort', cleanup, { once: true });
    return () => navigationSignal.removeEventListener('abort', cleanup);
  }, [navigationSignal]);

  const load = useCallback(
    async (useWorker = useWorkerRef.current) => {
      if (navigationSignal?.aborted) return;
      useWorkerRef.current = useWorker;
      abortRef.current?.abort();
      const abort = new AbortController();
      abortRef.current = abort;
      let decoder: ReturnType<typeof createReplayDecoder> | undefined;
      const terminateDecoder = () => decoder?.terminate();
      abort.signal.addEventListener('abort', terminateDecoder, { once: true });
      try {
        setPlaying(false);
        priorityRef.current = undefined;
        setPendingSeek(undefined);
        setState({ status: 'loading', progress: 'Fetching film manifest...' });
        const film = await haloInfiniteClient.spectateMatch(match.MatchId, {
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        const { BlobStoragePathPrefix } = film;
        setFilmEndMs(
          film.CustomData.Chunks.filter(
            (chunk) => chunk.ChunkType === 2,
          ).reduce(
            (end, chunk) =>
              Math.max(
                end,
                chunk.ChunkStartTimeOffsetMilliseconds +
                  chunk.DurationMilliseconds,
              ),
            0,
          ),
        );
        // Loaded on demand so the parser stays out of the main bundle.
        const { loadFilm, decodeReplay } = await import('../../lib/film');
        if (abort.signal.aborted) return;
        let mapVariantBytes: ArrayBuffer | undefined;
        try {
          setState({
            status: 'loading',
            progress: 'Fetching map objectives...',
          });
          if (match.MatchInfo?.MapVariant)
            mapVariantBytes = await loadMapVariantBytes(
              match.MatchInfo.MapVariant,
              (assetId, versionId) =>
                haloInfiniteClient.getSpecificAssetVersion(
                  AssetKind.Map,
                  assetId,
                  versionId,
                  { signal: abort.signal },
                ),
              (prefix, file) =>
                haloInfiniteClient.getFilmChunk(prefix, file, {
                  signal: abort.signal,
                }),
              abort.signal,
            );
        } catch (error) {
          if (abort.signal.aborted) return;
          console.warn(
            'Could not download map variant; static objectives are unavailable',
            error,
          );
        }
        if (abort.signal.aborted) return;
        if (useWorker) decoder = createReplayDecoder();
        let receivedReplay = false;
        const updateProgress = (progress: string) => {
          if (abort.signal.aborted) return;
          setState((current) =>
            current.status === 'ready'
              ? { ...current, progress }
              : { status: 'loading', progress },
          );
        };
        await loadFilm({
          film,
          match: { ...match, mapVariantBytes },
          signal: abort.signal,
          decode: decoder?.decode ?? decodeReplay,
          getPriorityTime: () => priorityRef.current,
          fetchChunk: (_index, fileRelativePath) =>
            haloInfiniteClient.getFilmChunk(
              BlobStoragePathPrefix,
              fileRelativePath,
              {
                signal: abort.signal,
              },
            ),
          onProgress: (downloaded, total) =>
            updateProgress(`Downloaded chunk ${downloaded}/${total}...`),
          onStage: updateProgress,
          onReplay: (replay, complete) => {
            if (abort.signal.aborted) return;
            if (!receivedReplay) {
              timeRef.current =
                replay.gameClockStartMs ??
                replay.firstSpawnMs ??
                replay.startMs;
              setTimeMs(timeRef.current);
            }
            const target = priorityRef.current;
            if (target !== undefined && (target <= replay.endMs || complete)) {
              timeRef.current = Math.min(target, replay.endMs);
              setTimeMs(timeRef.current);
              priorityRef.current = undefined;
              setPendingSeek(undefined);
            }
            receivedReplay = true;
            setState({ status: 'ready', replay, complete });
          },
        });
      } catch (e) {
        if (abort.signal.aborted) return;
        setPlaying(false);
        priorityRef.current = undefined;
        setPendingSeek(undefined);
        const message = e instanceof Error ? e.message : String(e);
        setState((current) =>
          current.status === 'ready'
            ? { ...current, progress: undefined, error: message }
            : { status: 'error', message },
        );
      } finally {
        abort.signal.removeEventListener('abort', terminateDecoder);
        terminateDecoder();
      }
    },
    [haloInfiniteClient, match, navigationSignal],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Playback clock.
  useEffect(() => {
    if (state.status !== 'ready' || !playing || pendingSeek !== undefined)
      return;
    const { replay } = state;
    let frame = 0;
    let last = performance.now();
    let lastUiUpdate = last;
    const tick = (now: number) => {
      const delta = now - last;
      last = now;
      const next = Math.min(timeRef.current + delta * speed, replay.endMs);
      const ended = state.complete && next >= replay.endMs;
      timeRef.current = next;
      if (ended || now - lastUiUpdate >= PLAYBACK_UI_INTERVAL_MS) {
        lastUiUpdate = now;
        setTimeMs(next);
      }
      if (ended) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [state, playing, speed, pendingSeek]);

  // Keep the screen awake while playing (re-acquired after tab visibility changes).
  useEffect(() => {
    if (!playing || !('wakeLock' in navigator)) return;
    let sentinel: WakeLockSentinel | undefined;
    let cancelled = false;
    const acquire = async () => {
      try {
        const s = await navigator.wakeLock.request('screen');
        if (cancelled) void s.release();
        else sentinel = s;
      } catch {
        // Denied or unsupported; playback continues normally.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => {});
    };
  }, [playing]);

  const seek = useCallback(
    (next: number) => {
      if (state.status !== 'ready') return;
      setPlaying(false);
      const { replay } = state;
      if (next > replay.endMs && !state.complete) {
        if (state.error) return;
        priorityRef.current = next;
        setPendingSeek(next);
        return;
      }
      priorityRef.current = undefined;
      setPendingSeek(undefined);
      timeRef.current = next;
      setTimeMs(next);
    },
    [state],
  );

  if (state.status !== 'ready') {
    return (
      <Flex direction="column" align="center" justify="center" gap={2} h="100%">
        {state.status === 'error' ? (
          <>
            <Text color="red.500">Unable to load replay: {state.message}</Text>
            <Button onClick={() => load()}>Retry</Button>
            {/^Replay (worker|decoding worker)/.test(state.message) && (
              <Button
                onClick={() => load(false)}
                title="Parsing on the main thread may temporarily make this tab unresponsive"
              >
                <Cpu size={16} />
                Load Without Worker
              </Button>
            )}
          </>
        ) : (
          <>
            <Spinner />
            <Text>
              {state.status === 'loading'
                ? state.progress
                : 'Fetching film manifest...'}
            </Text>
          </>
        )}
      </Flex>
    );
  }

  const { replay } = state;
  const endMs = Math.max(filmEndMs, replay.endMs);
  const loadedPercent =
    endMs > replay.startMs
      ? Math.min(
          100,
          Math.max(
            0,
            ((replay.endMs - replay.startMs) / (endMs - replay.startMs)) * 100,
          ),
        )
      : 100;
  const playedPercent =
    endMs > replay.startMs
      ? Math.min(
          loadedPercent,
          Math.max(
            0,
            ((timeMs - replay.startMs) / (endMs - replay.startMs)) * 100,
          ),
        )
      : 0;
  const scores = [...replay.scores(timeMs)].sort(
    (first, second) => (first.team ?? Infinity) - (second.team ?? Infinity),
  );
  const gameClock = replay.gameClock?.(timeMs);
  const clockIndex = Math.min(
    1,
    scores.filter((score) => score.team !== undefined).length,
  );
  const teamIds = [
    ...new Set(
      replay.players.flatMap((p) => (p.team !== undefined ? [p.team] : [])),
    ),
  ].sort((a, b) => a - b);
  const [leftTeam, rightTeam] = teamIds;
  const leftPlayers = replay.players.filter((p) => p.team === leftTeam);
  const rightPlayers = replay.players.filter(
    (p) => rightTeam !== undefined && p.team === rightTeam,
  );
  const teamColorOf = (team: number | undefined) =>
    team !== undefined && teamColors.length > 0
      ? teamColors[team % teamColors.length]
      : undefined;
  return (
    <Flex direction="column" align="stretch" gap={2} h="100%" minH={0}>
      <Grid
        templateColumns="minmax(0, 1fr)"
        templateRows="minmax(0, 1fr) auto"
        columnGap={3}
        rowGap={2}
        flex={1}
        minH={0}
        w="100%"
      >
        <Splitter.RootProvider value={splitter} minW={0} minH={0} gap={2}>
          <Splitter.Panel id="replay" position="relative" minW={0} minH={0}>
            <Grid
              templateColumns={`${feedVisible ? 'minmax(0, 300px)' : '20px'} minmax(0, 1fr)`}
              columnGap={3}
              h="100%"
              minH={0}
            >
              <Box
                display="flex"
                flexDirection="row"
                h="100%"
                minW={0}
                maxW="100%"
                minH={0}
              >
                <Box
                  display={feedVisible ? 'block' : 'none'}
                  flex="0 1 280px"
                  minW={0}
                  minH={0}
                  bg="black.800"
                >
                  <EventFeed
                    entries={replay.eventFeed ?? replay.killFeed}
                    medalAssets={medalAssets}
                    timeMs={timeMs}
                    teamColors={teamColors}
                    visible={feedVisible}
                    onSeek={seek}
                  />
                </Box>
                <chakra.button
                  type="button"
                  aria-label={
                    feedVisible ? 'Hide event feed' : 'Show event feed'
                  }
                  aria-pressed={feedVisible}
                  title={feedVisible ? 'Hide event feed' : 'Show event feed'}
                  onClick={() => setFeedVisible((visible) => !visible)}
                  // Pull into the grid gap so the handle sits flush against the feed.
                  ml={feedVisible ? 2 : 0}
                  w="20px"
                  flexShrink={0}
                  display="flex"
                  alignItems="center"
                  justifyContent="center"
                  cursor="pointer"
                  borderRadius="sm"
                  bg="bg.emphasized"
                  color="fg"
                  _hover={{ bg: 'bg.muted' }}
                  _focusVisible={{
                    outline: '2px solid',
                    outlineColor: 'teal.500',
                  }}
                >
                  {feedVisible ? (
                    <ChevronLeft size={16} />
                  ) : (
                    <ChevronRight size={16} />
                  )}
                </chakra.button>
              </Box>
              <Box
                data-testid="replay-map-container"
                position="relative"
                h="100%"
                minW={0}
                minH={0}
                overflow="hidden"
              >
                <Box position="absolute" inset={0}>
                  <MiniMap
                    state={state}
                    clock={timeRef}
                    points={points}
                    timeMs={timeMs}
                    teamColors={teamColors}
                    objectives={state.replay.map.objectives}
                    background={background}
                    leftOverlay={leftPanel}
                    rightOverlay={rightPanel}
                    topOverlay={scoreboard}
                    compact={compact}
                  />
                </Box>
                <Grid
                  position="absolute"
                  inset={0}
                  templateColumns={
                    showCards ? `auto minmax(0, 1fr) auto` : 'minmax(0, 1fr)'
                  }
                  columnGap={3}
                  templateRows="minmax(0, 1fr)"
                  minH={0}
                  p={3}
                  pointerEvents="none"
                >
                  {showCards && (
                    <Box
                      ref={setLeftPanel}
                      h="100%"
                      minH={0}
                      pointerEvents="auto"
                    >
                      <TeamPanel
                        players={leftPlayers}
                        replay={replay}
                        points={points}
                        timeMs={timeMs}
                        color={teamColorOf(leftTeam)}
                        side="left"
                      />
                    </Box>
                  )}
                  <Box position="relative" minW={0} minH={0}>
                    <Flex
                      ref={setScoreboard}
                      data-testid="replay-scoreboard"
                      align="center"
                      justify="center"
                      gap={4}
                      minH={8}
                      fontVariantNumeric="tabular-nums"
                      position="relative"
                      textShadow="0 1px 3px black"
                    >
                      <Button
                        hideBelow="md"
                        pointerEvents="auto"
                        size="2xs"
                        variant={cardsVisible ? 'subtle' : 'outline'}
                        position="absolute"
                        left={0}
                        top="50%"
                        transform="translateY(-50%)"
                        aria-label={
                          cardsVisible
                            ? 'Hide player cards'
                            : 'Show player cards'
                        }
                        aria-pressed={cardsVisible}
                        title={
                          cardsVisible
                            ? 'Hide player cards'
                            : 'Show player cards'
                        }
                        onClick={() => setCardsVisible((v) => !v)}
                      >
                        <Users size={14} />
                      </Button>
                      {scores.map((s, i) => (
                        <Fragment key={s.team ?? `slot${i}`}>
                          {i === clockIndex && gameClock && (
                            <Text
                              aria-label="Game clock"
                              data-testid="game-clock"
                              fontVariantNumeric="tabular-nums"
                            >
                              {formatTime(gameClock?.left * 1000)}
                            </Text>
                          )}
                          <Text
                            fontSize="2xl"
                            fontWeight="bold"
                            color={
                              s.team !== undefined && teamColors.length > 0
                                ? teamColors[s.team % teamColors.length]
                                : undefined
                            }
                          >
                            {s.roundsWon ?? s.score}
                          </Text>
                        </Fragment>
                      ))}
                      {clockIndex === scores.length && gameClock && (
                        <Text
                          aria-label="Game clock"
                          data-testid="game-clock"
                          fontVariantNumeric="tabular-nums"
                        >
                          {formatTime(gameClock?.left * 1000)}
                        </Text>
                      )}
                    </Flex>
                    {!state.complete && (
                      <Flex
                        data-testid="replay-loading-status"
                        position="absolute"
                        top={2}
                        right={2}
                        zIndex={1}
                        align="center"
                        gap={2}
                        maxW="min(360px, 60%)"
                        p={2}
                        bg="blackAlpha.800"
                        borderRadius="sm"
                        pointerEvents="auto"
                        role="status"
                        aria-label="Replay loading status"
                      >
                        {!state.error && <Spinner size="xs" />}
                        <Text
                          minW={0}
                          fontSize="sm"
                          color={state.error ? 'red.500' : undefined}
                        >
                          {state.error
                            ? `Loading stopped: ${state.error}`
                            : (state.progress ??
                              'Loading more of the replay...')}
                        </Text>
                        {state.error && (
                          <Button
                            size="xs"
                            onClick={() => load()}
                            flexShrink={0}
                          >
                            Retry
                          </Button>
                        )}
                      </Flex>
                    )}
                  </Box>
                  {showCards && (
                    <Box
                      ref={setRightPanel}
                      h="100%"
                      minH={0}
                      pointerEvents="auto"
                    >
                      <TeamPanel
                        players={rightPlayers}
                        replay={replay}
                        points={points}
                        timeMs={timeMs}
                        color={teamColorOf(rightTeam)}
                        side="right"
                      />
                    </Box>
                  )}
                </Grid>
              </Box>
              {!compact &&
                mediaCollapsed &&
                mediaHintReady &&
                !mediaHintDismissed && (
                  <Flex
                    position="absolute"
                    top="50%"
                    right={3}
                    transform="translateY(-50%)"
                    zIndex={2}
                    align="start"
                    gap={2}
                    maxW="min(280px, calc(100% - 24px))"
                    p={3}
                    bg="bg.emphasized"
                    borderWidth="1px"
                    borderRadius="md"
                    boxShadow="md"
                    _after={{
                      content: '""',
                      position: 'absolute',
                      left: '100%',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      borderTop: '7px solid transparent',
                      borderBottom: '7px solid transparent',
                      borderLeft: '8px solid',
                      borderLeftColor: 'bg.emphasized',
                    }}
                    role="note"
                    aria-label="Media panel feature"
                  >
                    <Text fontSize="sm">
                      Add gameplay footage to watch alongside the replay. Click
                      to open the media panel.
                    </Text>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label="Dismiss media panel hint"
                      onClick={() => setMediaHintDismissed(true)}
                      flexShrink={0}
                    >
                      <X size={14} />
                    </Button>
                  </Flex>
                )}
              {pendingSeek !== undefined && (
                <Flex
                  position="absolute"
                  inset={0}
                  align="center"
                  justify="center"
                  bg="blackAlpha.600"
                  pointerEvents="none"
                  role="status"
                  aria-label="Loading requested replay position"
                >
                  <Spinner size="xl" />
                </Flex>
              )}
            </Grid>
          </Splitter.Panel>
          <Splitter.ResizeTrigger
            id={`replay:${MEDIA_PANEL_ID}`}
            hideBelow="md"
            aria-label={
              mediaCollapsed
                ? 'Media panel (click to expand)'
                : 'Resize media panel (click to collapse)'
            }
            title={
              mediaCollapsed
                ? 'Click to show media'
                : 'Drag to resize, click to hide media'
            }
            onClick={(event) => {
              if (event.detail === 0 || !splitterPointerRef.current?.dragged)
                toggleMediaPanel();
              splitterPointerRef.current = undefined;
            }}
            // zag-js's resize math throws when resizing from a 0-size panel.
            onPointerDownCapture={(e) => {
              splitterPointerRef.current = {
                x: e.clientX,
                y: e.clientY,
                dragged: false,
              };
              if (mediaCollapsed) e.stopPropagation();
            }}
            onPointerMoveCapture={(e) => {
              const pointer = splitterPointerRef.current;
              if (
                pointer &&
                Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 4
              )
                pointer.dragged = true;
            }}
            onKeyDownCapture={(e) => {
              if (!mediaCollapsed) return;
              e.stopPropagation();
              if (e.key === 'Enter') toggleMediaPanel();
            }}
          >
            <Splitter.ResizeTriggerSeparator bg="border" />
            <Splitter.ResizeTriggerIndicator
              position="absolute"
              top="50%"
              left="50%"
              transform="translate(-50%, -50%)"
              display="flex"
              alignItems="center"
              justifyContent="center"
              minW={6}
              minH={8}
              pointerEvents="none"
              aria-hidden="true"
            >
              <Video size={14} />
            </Splitter.ResizeTriggerIndicator>
          </Splitter.ResizeTrigger>
          <Splitter.Panel
            id={MEDIA_PANEL_ID}
            hideBelow="md"
            minW={0}
            minH={0}
            // zag-js applies minSize as min-width until a panel is explicitly collapsed.
            style={mediaCollapsed ? { minWidth: 0 } : undefined}
          >
            <MediaPanel
              clock={timeRef}
              timeMs={timeMs}
              playing={playing}
              speed={speed}
              waiting={
                pendingSeek !== undefined ||
                (playing && !state.complete && timeMs >= replay.endMs)
              }
              aligning={aligning}
              onAligningChange={(next) => {
                if (next) setPlaying(false);
                setAligning(next);
              }}
              match={match}
              matchDurationMs={endMs}
            />
          </Splitter.Panel>
        </Splitter.RootProvider>
        <Flex align="center" gap={3} gridColumn="1 / -1">
          <Button
            size="sm"
            aria-label={playing ? 'Pause' : 'Play'}
            disabled={aligning}
            title={
              aligning ? 'Finish aligning media to resume playback' : undefined
            }
            onClick={() => {
              if (!playing && state.complete && timeRef.current >= replay.endMs)
                timeRef.current = replay.startMs;
              setTimeMs(timeRef.current);
              setPlaying((p) => !p);
            }}
          >
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </Button>
          <Box
            data-testid="replay-seek-track"
            position="relative"
            flexGrow={1}
            display="flex"
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const usable = Math.max(rect.width - THUMB_PX, 1);
              const x = Math.min(
                Math.max(e.clientX - rect.left - THUMB_PX / 2, 0),
                usable,
              );
              setHover({
                px: x + THUMB_PX / 2,
                timeMs:
                  replay.startMs + (x / usable) * (endMs - replay.startMs),
              });
            }}
            onPointerLeave={() => setHover(undefined)}
          >
            <Slider.Root
              aria-label={['Replay position']}
              flexGrow={1}
              min={replay.startMs}
              max={endMs}
              step={100}
              value={[pendingSeek ?? timeMs]}
              getAriaValueText={({ value }) =>
                `${formatTime(value)} of ${formatTime(endMs)}, loaded through ${formatTime(replay.endMs)}`
              }
              onValueChange={({ value: [next] }) => seek(next)}
            >
              <Slider.Control>
                <Slider.Track bg="gray.600">
                  <Box
                    position="absolute"
                    insetY={0}
                    left={0}
                    w={`${loadedPercent}%`}
                    bg="gray.400"
                    pointerEvents="none"
                    aria-hidden="true"
                    data-testid="replay-loaded-range"
                  />
                  <Box
                    position="absolute"
                    insetY={0}
                    left={0}
                    w={`${playedPercent}%`}
                    bg="teal.500"
                    pointerEvents="none"
                    aria-hidden="true"
                    data-testid="replay-played-range"
                  />
                </Slider.Track>
                <Slider.Thumbs />
              </Slider.Control>
            </Slider.Root>
            {hover && (
              <Text
                position="absolute"
                bottom="100%"
                left={`${hover.px}px`}
                transform="translateX(-50%)"
                mb={1}
                px={2}
                py={0.5}
                rounded="md"
                bg="blackAlpha.800"
                color="white"
                fontSize="xs"
                fontVariantNumeric="tabular-nums"
                pointerEvents="none"
                whiteSpace="nowrap"
              >
                {formatTime(hover.timeMs)}
              </Text>
            )}
          </Box>
          <Text fontVariantNumeric="tabular-nums" minW="90px" textAlign="right">
            {formatTime(pendingSeek ?? timeMs)} / {formatTime(endMs)}
          </Text>
          <NativeSelect.Root size="xs" maxW="60px">
            <NativeSelect.Field
              value={speed}
              onChange={(e) => setSpeed(Number(e.currentTarget.value))}
              aria-label="Playback speed"
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}x
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </Flex>
      </Grid>
    </Flex>
  );
}
