import { useCallback, useState } from 'react';

interface HistoryStore<T> {
  past: T[];
  present: T;
  future: T[];
}

export interface UseHistoryResult<T> {
  state: T;
  setState: (next: T | ((prev: T) => T)) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  resetHistory: (initialState: T) => void;
  pruneHistory: (transformSnapshot: (snapshot: T) => T | null) => void;
}

/**
 * Generic bounded Undo/Redo history hook (default max 30 snapshots)
 * to keep memory usage predictable on multi-page PDF documents.
 */
export function useHistory<T>(initialState: T, maxHistory = 30): UseHistoryResult<T> {
  const [history, setHistory] = useState<HistoryStore<T>>({
    past: [],
    present: initialState,
    future: [],
  });

  const setState = useCallback(
    (next: T | ((prev: T) => T)) => {
      setHistory((curr) => {
        const resolved =
          typeof next === 'function'
            ? (next as (prev: T) => T)(curr.present)
            : next;

        if (Object.is(resolved, curr.present)) {
          return curr;
        }

        const nextPast = [...curr.past, curr.present];
        const trimmedPast =
          nextPast.length > maxHistory
            ? nextPast.slice(nextPast.length - maxHistory)
            : nextPast;

        return {
          past: trimmedPast,
          present: resolved,
          future: [],
        };
      });
    },
    [maxHistory],
  );

  const undo = useCallback(() => {
    setHistory((curr) => {
      if (curr.past.length === 0) {
        return curr;
      }
      const previous = curr.past[curr.past.length - 1];
      const nextPast = curr.past.slice(0, -1);
      return {
        past: nextPast,
        present: previous,
        future: [curr.present, ...curr.future].slice(0, maxHistory),
      };
    });
  }, [maxHistory]);

  const redo = useCallback(() => {
    setHistory((curr) => {
      if (curr.future.length === 0) {
        return curr;
      }
      const next = curr.future[0];
      const nextFuture = curr.future.slice(1);
      const nextPast = [...curr.past, curr.present];
      return {
        past:
          nextPast.length > maxHistory
            ? nextPast.slice(nextPast.length - maxHistory)
            : nextPast,
        present: next,
        future: nextFuture,
      };
    });
  }, [maxHistory]);

  const resetHistory = useCallback((nextInitial: T) => {
    setHistory({
      past: [],
      present: nextInitial,
      future: [],
    });
  }, []);

  const pruneHistory = useCallback(
    (transformSnapshot: (snapshot: T) => T | null) => {
      setHistory((curr) => {
        const pruneList = (items: T[]): T[] => {
          const out: T[] = [];
          for (const item of items) {
            const next = transformSnapshot(item);
            if (next !== null) {
              out.push(next);
            }
          }
          return out;
        };

        return {
          past: pruneList(curr.past),
          present: curr.present,
          future: pruneList(curr.future),
        };
      });
    },
    [],
  );

  return {
    state: history.present,
    setState,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    resetHistory,
    pruneHistory,
  };
}
