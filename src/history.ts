/** One file changed by a save. `null` means the file did not exist. */
export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
}

/** What undoing or redoing one step does to one file: it must hold `expected`, and gets `target`. */
export interface Replay {
  path: string;
  expected: string | null;
  target: string | null;
}

export type Direction = "undo" | "redo";

interface Stacks {
  undo: FileChange[][];
  redo: FileChange[][];
}

/**
 * Undo and redo for trees, one history per tree. A step is everything one save
 * changed: the tree note and any person notes, as whole texts. A step is only
 * replayed while every file still holds the text that step left behind, so a
 * note changed by hand in between is never overwritten.
 */
export class TreeHistory {
  private trees = new Map<string, Stacks>();

  constructor(private limit = 100) {}

  record(key: string, changes: FileChange[]): void {
    const real = changes.filter((c) => c.before !== c.after);
    if (!real.length) return;
    const stacks = this.stacks(key);
    stacks.undo.push(real);
    if (stacks.undo.length > this.limit) stacks.undo.shift();
    stacks.redo = [];
  }

  canUndo(key: string): boolean {
    return !!this.trees.get(key)?.undo.length;
  }

  canRedo(key: string): boolean {
    return !!this.trees.get(key)?.redo.length;
  }

  /** The files the next undo or redo would change, or `undefined` when there is none. */
  next(key: string, direction: Direction): Replay[] | undefined {
    const stack = this.trees.get(key)?.[direction];
    const step = stack?.[stack.length - 1];
    if (!step) return undefined;
    return step.map((c) =>
      direction === "undo" ? { path: c.path, expected: c.after, target: c.before } : { path: c.path, expected: c.before, target: c.after }
    );
  }

  /** Marks the step from `next` as replayed. */
  done(key: string, direction: Direction): void {
    const stacks = this.trees.get(key);
    const step = stacks?.[direction].pop();
    if (stacks && step) stacks[direction === "undo" ? "redo" : "undo"].push(step);
  }

  rename(oldKey: string, newKey: string): void {
    const stacks = this.trees.get(oldKey);
    if (!stacks) return;
    this.trees.delete(oldKey);
    this.trees.set(newKey, stacks);
  }

  forget(key: string): void {
    this.trees.delete(key);
  }

  private stacks(key: string): Stacks {
    let stacks = this.trees.get(key);
    if (!stacks) this.trees.set(key, (stacks = { undo: [], redo: [] }));
    return stacks;
  }
}
