/**
 * A process-local write observation clock. All participating stores must share
 * the same instance and bracket the whole write, including any awaited commit.
 * It does not serialize writes, protect unregistered writes, or coordinate
 * across processes. A validated read is current at its validation point only.
 */
export interface LibraryStructuralClock {
  beginWrite(): () => void;
  withWrite<T>(run: () => T | Promise<T>): Promise<T>;
  observeIdle(): number | null;
  isUnchanged(observation: number): boolean;
}

export function createLibraryStructuralClock(): LibraryStructuralClock {
  let generation = 0;
  let active = 0;

  function beginWrite(): () => void {
    // Refuse to wrap (which could revalidate an old observation).
    if (generation === Number.MAX_SAFE_INTEGER) {
      throw new Error('Library structural observation clock exhausted');
    }
    generation += 1;
    active += 1;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      active -= 1;
    };
  }

  return {
    beginWrite,
    async withWrite<T>(run: () => T | Promise<T>): Promise<T> {
      const end = beginWrite();
      try {
        return await run();
      } finally {
        end();
      }
    },
    observeIdle: () => (active === 0 ? generation : null),
    isUnchanged: (observation) => active === 0 && generation === observation,
  };
}
