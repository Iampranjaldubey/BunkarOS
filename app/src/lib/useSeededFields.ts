// #24 (review round 4): fill an edit form from the record it edits without overwriting what the user typed.
import { useCallback, useEffect, useRef } from 'react';

/**
 * Every time `source` changes (the record loads late, a newer copy arrives, prices come back after a refresh, or the
 * screen re-reads records because an unrelated entry arrived), each field the user has not touched takes the record's
 * value; touched fields keep the user's value. `seed` gets `untouched(field)` to check.
 * Returns `touch(field)`: call it from that field's change handler.
 * A form for another record must be a new component instance (render it with `key={id}`), so nothing typed for one
 * record is carried into another.
 */
export function useSeededFields<S>(source: S | undefined, seed: (src: S, untouched: (field: string) => boolean) => void): (field: string) => void {
  const touched = useRef(new Set<string>());
  const seedRef = useRef(seed);
  useEffect(() => { seedRef.current = seed; });
  useEffect(() => {
    if (source !== undefined) seedRef.current(source, (field) => !touched.current.has(field));
  }, [source]);
  return useCallback((field: string) => { touched.current.add(field); }, []);
}
