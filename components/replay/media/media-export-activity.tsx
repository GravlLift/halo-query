'use client';

import {
  Box,
  Flex,
  HStack,
  IconButton,
  Progress,
  Separator,
  Text,
} from '@chakra-ui/react';
import { Check, ChevronDown, Download, FileWarning, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { mediaExportStore, type MediaExportJob } from './media-export-store';

const emptyJobs: MediaExportJob[] = [];
const serverSnapshot = () => emptyJobs;

const stageLabel: Record<MediaExportJob['stage'], string> = {
  selecting: 'Choosing destination',
  trimming: 'Trimming',
  exporting: 'Exporting',
  finalizing: 'Finalizing',
  complete: 'Complete',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function MediaExportActivity() {
  const jobs = useSyncExternalStore(
    mediaExportStore.subscribe,
    mediaExportStore.getSnapshot,
    serverSnapshot,
  );
  const expanded = useSyncExternalStore(
    mediaExportStore.subscribe,
    mediaExportStore.getExpandedSnapshot,
    () => true,
  );
  if (jobs.length === 0) return null;
  const active = jobs.filter((job) =>
    ['selecting', 'trimming', 'exporting', 'finalizing'].includes(job.stage),
  ).length;
  return (
    <Box
      position="fixed"
      right={{ base: 2, md: 4 }}
      bottom={{ base: 2, md: 4 }}
      zIndex="overlay"
      maxW="calc(100vw - 1rem)"
    >
      {expanded && (
        <Box
          mb={2}
          w="360px"
          maxW="calc(100vw - 1rem)"
          bg="bg.panel"
          borderWidth="1px"
          borderColor="border"
          boxShadow="lg"
          borderRadius="sm"
        >
          <HStack px={3} py={2} justify="space-between">
            <Text fontWeight="semibold" fontSize="sm">
              Exports
            </Text>
            <IconButton
              size="xs"
              variant="ghost"
              aria-label="Collapse exports"
              title="Collapse exports"
              onClick={() => mediaExportStore.setExpanded(false)}
            >
              <ChevronDown size={16} />
            </IconButton>
          </HStack>
          <Separator />
          <Box maxH="min(50vh, 400px)" overflowY="auto">
            {jobs.map((job, index) => (
              <Box key={job.id} px={3} py={2}>
                {index > 0 && <Separator mb={2} />}
                <Flex gap={2} align="start">
                  <Box
                    flexShrink={0}
                    mt={1}
                    color={job.stage === 'failed' ? 'red.500' : 'fg.muted'}
                  >
                    {job.stage === 'complete' ? (
                      <Check size={16} />
                    ) : job.stage === 'failed' ? (
                      <FileWarning size={16} />
                    ) : job.stage === 'cancelled' ? (
                      <X size={16} />
                    ) : (
                      <Download size={16} />
                    )}
                  </Box>
                  <Box flex={1} minW={0}>
                    <Text
                      fontSize="sm"
                      fontWeight="medium"
                      overflowWrap="anywhere"
                    >
                      {job.filename}
                    </Text>
                    <Text
                      fontSize="xs"
                      color={job.stage === 'failed' ? 'red.500' : 'fg.muted'}
                    >
                      {job.detail ?? stageLabel[job.stage]}
                    </Text>
                    {job.error && (
                      <Text
                        fontSize="xs"
                        color="red.500"
                        overflowWrap="anywhere"
                      >
                        {job.error}
                      </Text>
                    )}
                    {job.warnings?.map((warning, warningIndex) => (
                      <Text
                        key={warningIndex}
                        fontSize="xs"
                        color="orange.500"
                        overflowWrap="anywhere"
                      >
                        {warning}
                      </Text>
                    ))}
                    {(job.stage === 'trimming' ||
                      job.stage === 'exporting' ||
                      job.stage === 'finalizing') && (
                      <Progress.Root
                        aria-label={`Export progress: ${job.filename}`}
                        mt={1}
                        size="xs"
                        value={
                          job.total > 0
                            ? Math.min(
                                100,
                                Math.max(0, (job.completed / job.total) * 100),
                              )
                            : null
                        }
                      >
                        <Progress.Track
                          aria-label={`Export progress: ${job.filename}`}
                        >
                          <Progress.Range />
                        </Progress.Track>
                        {job.total > 0 && (
                          <HStack
                            mt={1}
                            justify="space-between"
                            fontSize="xs"
                            color="fg.muted"
                          >
                            <Text>
                              {job.stage === 'trimming'
                                ? `${Math.floor(job.completed)} / ${job.total} recordings`
                                : `${(job.completed / 1024 ** 2).toFixed(1)} / ${(job.total / 1024 ** 2).toFixed(1)} MB`}
                            </Text>
                            <Progress.ValueText />
                          </HStack>
                        )}
                      </Progress.Root>
                    )}
                  </Box>
                </Flex>
              </Box>
            ))}
          </Box>
        </Box>
      )}
      <HStack justify="end">
        <IconButton
          aria-label={
            expanded
              ? 'Hide export history'
              : `Show export history (${jobs.length})`
          }
          title={
            active
              ? `${active} export${active === 1 ? '' : 's'} in progress`
              : 'Export history'
          }
          aria-expanded={expanded}
          onClick={() => mediaExportStore.setExpanded(!expanded)}
          size="sm"
          w="auto"
          minW="48px"
          px={3}
          boxShadow="md"
        >
          <Download size={16} />
          <Text fontSize="xs">{active || jobs.length}</Text>
        </IconButton>
      </HStack>
    </Box>
  );
}
