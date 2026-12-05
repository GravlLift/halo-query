import { CloseButton, Dialog, Portal } from '@chakra-ui/react';
import type { MediaConfiguration } from './media-configuration';
import { type MediaSource, MediaSourcePicker } from './media-source-picker';

export function MediaSourceDialog({
  open,
  onOpenChange,
  onSelect,
  matchId,
  files,
  onImport,
  initialFiles,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (source: MediaSource) => void;
  matchId: string;
  files: File[];
  onImport: (configuration: MediaConfiguration, sources: MediaSource[]) => void;
  initialFiles?: File[];
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={({ open: next }) => onOpenChange(next)}
      size="xl"
      placement="center"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Add media</Dialog.Title>
            </Dialog.Header>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Dialog.CloseTrigger>
            <Dialog.Body pb={6}>
              {/* Mounted only while open so each visit starts with a fresh form. */}
              {open && (
                <MediaSourcePicker
                  matchId={matchId}
                  files={files}
                  initialFiles={initialFiles}
                  onSelect={(source) => {
                    onSelect(source);
                    onOpenChange(false);
                  }}
                  onImport={(configuration, sources) => {
                    onImport(configuration, sources);
                    onOpenChange(false);
                  }}
                />
              )}
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
