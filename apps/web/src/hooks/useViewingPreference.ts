import { useCallback, useState } from 'react';

// Store only presentation choices. Never restore a match cursor or a reading position.
export function useViewingPreference<T extends string>(key: string, choices: readonly T[], initial: T) {
  const storageKey = 'krikbuzz.view.' + key;
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return choices.find((choice) => choice === saved) ?? initial;
    } catch {
      return initial;
    }
  });
  const select = useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.localStorage.setItem(storageKey, next);
      } catch {
        /* Session only. */
      }
    },
    [storageKey],
  );
  return [value, select] as const;
}
