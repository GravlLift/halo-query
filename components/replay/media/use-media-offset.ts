import { useCallback, useEffect, useState } from 'react';

const roundOffset = (value: number) => Math.round(value * 100) / 100;

export const offsetStorageKey = (matchId: string, sourceKey: string) =>
  `halo-query:media-offset:${matchId}:${sourceKey}`;

export function readSavedOffset(key: string) {
  try {
    const saved = localStorage.getItem(key);
    if (saved === null) return undefined;
    const value = Number(saved);
    return Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Offset state for one media item, persisted to localStorage under `storageKey`. */
export interface MediaOffsetProps {
  initialOffsetSec?: number;
  onOffsetChange?: (offset: number) => void;
}

export function useMediaOffset(
  storageKey: string,
  { initialOffsetSec, onOffsetChange }: MediaOffsetProps = {},
) {
  const [offset, setOffset] = useState(initialOffsetSec);
  const [offsetText, setOffsetText] = useState(
    initialOffsetSec === undefined ? '' : initialOffsetSec.toFixed(2),
  );

  const applyOffset = useCallback((next: number) => {
    const rounded = roundOffset(next);
    setOffset(rounded);
    setOffsetText(rounded.toFixed(2));
  }, []);

  /** Applies the saved offset if one exists, otherwise the computed fallback. */
  const restoreOrApply = useCallback(
    async (fallback: () => number | Promise<number>) => {
      const saved = initialOffsetSec ?? readSavedOffset(storageKey);
      applyOffset(saved ?? (await fallback()));
    },
    [storageKey, initialOffsetSec, applyOffset],
  );

  const onOffsetInput = useCallback(
    ({ value, valueAsNumber }: { value: string; valueAsNumber: number }) => {
      setOffsetText(value);
      if (Number.isFinite(valueAsNumber)) setOffset(roundOffset(valueAsNumber));
    },
    [],
  );

  useEffect(() => {
    if (offset === undefined) return;
    onOffsetChange?.(offset);
  }, [offset, onOffsetChange]);

  useEffect(() => {
    if (offset === undefined) return;
    try {
      localStorage.setItem(storageKey, String(offset));
    } catch {
      // Storage may be full or disabled; the offset still works for this session.
    }
  }, [storageKey, offset]);

  return { offset, offsetText, applyOffset, restoreOrApply, onOffsetInput };
}
