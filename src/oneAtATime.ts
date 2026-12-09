/**
 * Wraps a redraw so runs never overlap. Calls made while a run is going on are
 * merged into one more run after it: one save changes several files, and each
 * change asks for a redraw, but only the last state needs drawing. Because runs
 * never overlap, an older run can no longer finish after a newer one.
 */
export function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let again = false;
  const loop = async (): Promise<void> => {
    try {
      do {
        again = false;
        try {
          await run();
        } catch (error) {
          // a newer run is wanted anyway; otherwise the caller hears about the failure
          if (!again) throw error;
        }
      } while (again);
    } finally {
      running = null;
    }
  };
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = loop();
    return running;
  };
}
