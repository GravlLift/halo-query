import {
  Box,
  Button,
  FileUpload,
  Flex,
  Grid,
  Icon,
  Input,
  Separator,
  Stack,
  Text,
} from '@chakra-ui/react';
import { Link, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS } from './file-media-item';
import { parseTwitchVideoUrl, type TwitchVideo } from './twitch';
import type { MediaConfiguration } from './media-configuration';
import { MediaConfigurationImport } from './media-configuration-import';
import { isMediaBundle } from './media-bundle';

const ACCEPTED_TYPES = [
  'video/*',
  'audio/*',
  'application/json',
  '.json',
  'application/zip',
  'application/x-zip-compressed',
  '.zip',
  ...VIDEO_EXTENSIONS,
  ...AUDIO_EXTENSIONS,
];

export type MediaSource =
  | { kind: 'file'; file: File }
  | { kind: 'twitch'; video: TwitchVideo };

export const mediaSourceLabel = (source: MediaSource) =>
  source.kind === 'file' ? source.file.name : `Twitch ${source.video.id}`;

/** Empty media slot: drop a local file or paste a Twitch VOD URL. */
export function MediaSourcePicker({
  onSelect,
  matchId,
  files,
  onImport,
  initialFiles,
}: {
  onSelect: (source: MediaSource) => void;
  matchId: string;
  files: File[];
  onImport: (configuration: MediaConfiguration, sources: MediaSource[]) => void;
  initialFiles?: File[];
}) {
  const [twitchUrl, setTwitchUrl] = useState('');
  const [twitchError, setTwitchError] = useState<string>();
  const [fileError, setFileError] = useState<string>();
  const [configuration, setConfiguration] = useState<{
    file: File;
    files: File[];
  }>();
  const processedDrop = useRef(false);

  const selectFiles = useCallback(
    (acceptedFiles: File[]) => {
      if (acceptedFiles.length === 0) return;
      setFileError(undefined);
      const configurations = acceptedFiles.filter(
        (file) =>
          file.type === 'application/json' ||
          file.name.toLowerCase().endsWith('.json') ||
          isMediaBundle(file),
      );
      if (configurations.length > 1) {
        setFileError('Select one media configuration at a time.');
        return;
      }
      const mediaFiles = acceptedFiles.filter(
        (file) => !configurations.includes(file),
      );
      if (configurations.length === 1) {
        setConfiguration({
          file: configurations[0],
          files: [...files, ...mediaFiles],
        });
        return;
      }
      for (const file of mediaFiles) onSelect({ kind: 'file', file });
    },
    [files, onSelect],
  );

  useEffect(() => {
    if (!initialFiles || processedDrop.current) return;
    processedDrop.current = true;
    if (initialFiles.length > 5) {
      setFileError('Select up to 5 files at a time.');
      return;
    }
    const accepted = initialFiles.every((file) => {
      const name = file.name.toLowerCase();
      return (
        file.type.startsWith('video/') ||
        file.type.startsWith('audio/') ||
        file.type === 'application/json' ||
        isMediaBundle(file) ||
        name.endsWith('.json') ||
        [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS].some((extension) =>
          name.endsWith(extension),
        )
      );
    });
    if (!accepted) {
      setFileError('Select video, audio, or a media configuration file.');
      return;
    }
    selectFiles(initialFiles);
  }, [initialFiles, selectFiles]);

  const submitTwitch = () => {
    const video = parseTwitchVideoUrl(twitchUrl);
    if (!video) {
      setTwitchError('Enter a Twitch VOD link like twitch.tv/videos/123456.');
      return;
    }
    onSelect({ kind: 'twitch', video });
  };

  return (
    <Stack gap={4}>
      {!configuration && (
        <Grid templateColumns="minmax(0, 1fr) auto minmax(0, 1fr)" gap={2}>
          <FileUpload.Root
            maxFiles={5}
            accept={ACCEPTED_TYPES}
            acceptedFiles={[]}
            alignItems="stretch"
            minW={0}
            onFileChange={({ acceptedFiles }) => selectFiles(acceptedFiles)}
          >
            <FileUpload.HiddenInput aria-label="Media or configuration files" />
            <FileUpload.Dropzone flex={1} minH="120px" px={3}>
              <Icon size="md" color="fg.muted">
                <Upload />
              </Icon>
              <FileUpload.DropzoneContent>
                <Box>Drop video, audio, or configuration here</Box>
                <Box color="fg.muted" fontSize="xs">
                  Halo Query will attempt to sync the media to the replay
                  timeline
                </Box>
              </FileUpload.DropzoneContent>
            </FileUpload.Dropzone>
          </FileUpload.Root>
          <Separator orientation="vertical" h="full" />
          <Flex
            as="form"
            minW={0}
            minH="120px"
            direction="column"
            align="center"
            justify="center"
            gap={2}
            p={3}
            borderWidth="1px"
            borderStyle="dashed"
            borderColor="border.emphasized"
            borderRadius="l2"
            onSubmit={(e) => {
              e.preventDefault();
              submitTwitch();
            }}
          >
            <Icon size="md" color="fg.muted">
              <Link />
            </Icon>
            <Text>Paste a Twitch VOD URL</Text>
            <Flex gap={2} w="full">
              <Input
                size="xs"
                minW={0}
                placeholder="twitch.tv/videos/..."
                aria-label="Twitch VOD URL"
                value={twitchUrl}
                onChange={(e) => {
                  setTwitchUrl(e.currentTarget.value);
                  setTwitchError(undefined);
                }}
              />
            </Flex>
            <Button type="submit" disabled={!twitchUrl.trim()}>
              Add
            </Button>
            {twitchError && (
              <Text fontSize="xs" color="red.500">
                {twitchError}
              </Text>
            )}
          </Flex>
        </Grid>
      )}
      {fileError && (
        <Text role="alert" color="red.500">
          {fileError}
        </Text>
      )}
      {configuration && (
        <MediaConfigurationImport
          file={configuration.file}
          files={configuration.files}
          matchId={matchId}
          onImport={onImport}
          onCancel={() => setConfiguration(undefined)}
          onError={(message) => {
            setFileError(message);
            setConfiguration(undefined);
          }}
        />
      )}
    </Stack>
  );
}
