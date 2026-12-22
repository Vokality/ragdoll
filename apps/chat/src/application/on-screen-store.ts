interface OnScreenItem<State> {
  state: State;
  listeners: Set<() => void>;
}

export interface OnScreenSource<State> {
  /** What an item shows until its first load finishes. */
  initial: State;
  load(id: string): Promise<State>;
  /** Hears about changes while anything is on screen. Returns how to stop. */
  listen(): () => void;
  /** Whether a load that just finished may replace what an item shows now. */
  canReplace(current: State): boolean;
}

/** State of items in the conversation, loaded and kept while on screen. */
export class OnScreenStore<State> {
  private readonly items = new Map<string, OnScreenItem<State>>();
  private stopListening: (() => void) | null = null;

  constructor(private readonly source: OnScreenSource<State>) {}

  get(id: string): State {
    return this.items.get(id)?.state ?? this.source.initial;
  }

  subscribe(id: string, listener: () => void): () => void {
    this.stopListening ??= this.source.listen();
    let item = this.items.get(id);
    if (!item) {
      item = { state: this.source.initial, listeners: new Set() };
      this.items.set(id, item);
      void this.load(id);
    }
    const { listeners } = item;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      if (this.items.get(id)?.listeners === listeners) this.items.delete(id);
      if (this.items.size) return;
      this.stopListening?.();
      this.stopListening = null;
    };
  }

  /** Does nothing for an item that is not on screen. */
  set(id: string, state: State): void {
    const item = this.items.get(id);
    if (!item) return;
    item.state = state;
    for (const listener of item.listeners) listener();
  }

  async load(id: string): Promise<void> {
    const item = this.items.get(id);
    if (!item) return;
    const state = await this.source.load(id);
    if (this.items.get(id) === item && this.source.canReplace(item.state))
      this.set(id, state);
  }

  /** Load every item again that a new result may replace. */
  reload(): void {
    for (const [id, { state }] of this.items)
      if (this.source.canReplace(state)) void this.load(id);
  }
}
