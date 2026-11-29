import { useEffect, useState } from "preact/hooks";

export interface Progress {
  started: number;
  finished: number;
}

type State = Record<string, Progress>;

/**
 * What the overlays are loading, for the indicator on the map: their tiles as the map asks for
 * them (see mapProtocols), and the app's own lookups (in [track]). Each overlay counts what it
 * started and finished since it was last done, which is its progress.
 */
export const Loading = {
  state: {} as State,
  listeners: new Set<(s: State) => void>(),

  set(state: State) {
    this.state = state;
    for (const l of this.listeners) l(state);
  },

  start(label: string) {
    const p = this.state[label];
    this.set({ ...this.state, [label]: { started: (p?.started ?? 0) + 1, finished: p?.finished ?? 0 } });
  },

  finish(label: string) {
    const p = this.state[label];
    if (!p) return;
    const rest = { ...this.state };
    // Once all it started is done, it's no longer loading.
    if (p.finished + 1 >= p.started) delete rest[label];
    else rest[label] = { started: p.started, finished: p.finished + 1 };
    this.set(rest);
  },

  /**
   * Forgets what's loading for overlays no longer shown ([shown] says by label): what they
   * still had going is cancelled, and mustn't hold up the indicator.
   */
  keepOnly(shown: (label: string) => boolean) {
    const kept = Object.fromEntries(Object.entries(this.state).filter(([label]) => shown(label)));
    if (Object.keys(kept).length !== Object.keys(this.state).length) this.set(kept);
  },

  /** Runs [block] as loading for [label]. */
  async track<T>(label: string, block: () => Promise<T>): Promise<T> {
    this.start(label);
    try {
      return await block();
    } finally {
      this.finish(label);
    }
  },
};

export function useLoading(): State {
  const [state, setState] = useState(Loading.state);
  useEffect(() => {
    Loading.listeners.add(setState);
    return () => void Loading.listeners.delete(setState);
  }, []);
  return state;
}
