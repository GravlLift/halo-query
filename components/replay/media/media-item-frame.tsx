import {
  Box,
  chakra,
  Flex,
  HStack,
  IconButton,
  NumberInput,
  Popover,
  Portal,
  Spinner,
  Text,
} from '@chakra-ui/react';
import { EllipsisVertical, GripVertical, X } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { useState } from 'react';

function Overlay({ children, bg }: { children: ReactNode; bg: string }) {
  return (
    <Flex
      position="absolute"
      inset={0}
      align="center"
      justify="center"
      gap={2}
      p={2}
      bg={bg}
      pointerEvents="none"
    >
      {children}
    </Flex>
  );
}

/** Header (title, offset input, remove) and status overlays shared by media items. */
export function MediaItemFrame({
  title,
  offset,
  offsetText,
  onOffsetInput,
  onRemove,
  error,
  notice,
  children,
  isAligning,
  dragHandleProps,
  showLoading = true,
}: {
  title: string;
  offset: number | undefined;
  offsetText: string;
  onOffsetInput: (details: { value: string; valueAsNumber: number }) => void;
  onRemove: () => void;
  error?: string;
  notice?: string;
  children: ReactNode;
  isAligning: boolean;
  dragHandleProps: HTMLAttributes<HTMLButtonElement>;
  showLoading?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <Flex direction="column" gap={1} bg="black.800" borderRadius="sm">
      <Box position="relative" minH="40px">
        {children}
        <chakra.button
          type="button"
          display="flex"
          position="absolute"
          top={1}
          left={1}
          zIndex={1}
          maxW="calc(100% - 48px)"
          px={2}
          py={0.5}
          borderRadius="sm"
          bg="blackAlpha.700"
          fontSize="sm"
          alignItems="center"
          gap={1}
          cursor="grab"
          _active={{ cursor: 'grabbing' }}
          aria-label={`Reorder ${title}`}
          title={`Drag or use arrow keys to reorder ${title}`}
          {...dragHandleProps}
        >
          <GripVertical
            size={14}
            style={{ flexShrink: 0 }}
            aria-hidden="true"
          />
          <Text truncate>{title}</Text>
        </chakra.button>
        <Popover.Root
          positioning={{ placement: 'left' }}
          open={isAligning || menuOpen}
          onOpenChange={({ open }) => setMenuOpen(open)}
          autoFocus={false}
        >
          <Popover.Trigger asChild>
            <IconButton
              position="absolute"
              top={1}
              right={1}
              zIndex={1}
              size="xs"
              variant="subtle"
              aria-label={`Options for ${title}`}
            >
              <EllipsisVertical size={14} />
            </IconButton>
          </Popover.Trigger>
          <Portal>
            <Popover.Positioner>
              <Popover.Content w="auto">
                <Popover.Body p={2}>
                  <HStack gap={2}>
                    <NumberInput.Root
                      size="xs"
                      w="96px"
                      step={0.2}
                      value={offsetText}
                      disabled={offset === undefined || !isAligning}
                      aria-label={`Offset for ${title} in seconds`}
                      title="Offset (seconds). Positive values play later in the media."
                      onValueChange={onOffsetInput}
                      allowMouseWheel
                    >
                      <NumberInput.Input />
                      <NumberInput.Control />
                    </NumberInput.Root>
                    <IconButton
                      size="xs"
                      aria-label={`Remove ${title}`}
                      onClick={onRemove}
                    >
                      <X size={14} />
                    </IconButton>
                  </HStack>
                </Popover.Body>
              </Popover.Content>
            </Popover.Positioner>
          </Portal>
        </Popover.Root>
        {error ? (
          <Overlay bg="blackAlpha.800">
            <Text role="alert" fontSize="sm" color="red.500" textAlign="center">
              {error}
            </Text>
          </Overlay>
        ) : offset === undefined ? (
          showLoading && (
            <Overlay bg="blackAlpha.600">
              <Spinner size="sm" />
              <Text fontSize="sm">Aligning to match...</Text>
            </Overlay>
          )
        ) : (
          notice && (
            <Overlay bg="blackAlpha.700">
              <Text fontSize="sm" textAlign="center">
                {notice}
              </Text>
            </Overlay>
          )
        )}
      </Box>
    </Flex>
  );
}
