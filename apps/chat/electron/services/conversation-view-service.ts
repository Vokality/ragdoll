import { serializeSlotState } from "@vokality/ragdoll-extensions";
import type {
  JsonValue,
  SerializedSlotState,
} from "@vokality/ragdoll-extensions";
import {
  dispatchSlotAction,
  type SlotActionRequest,
  type SlotStateStore,
} from "@vokality/ragdoll-extensions/slots";
import type {
  ConversationItem,
  ConversationViewChange,
} from "../../shared/conversation.js";
import type { OperationResult } from "../../shared/operation.js";
import {
  isConversationView,
  type ConversationViewSource,
} from "../domain/conversation.js";
import type { StorageRepository } from "../infrastructure/storage-repository.js";
import type { ServiceLogger } from "./service-logger.js";

export interface ExtensionViewSource {
  openView(
    extensionId: string,
    viewId: string,
    params: JsonValue,
  ): Promise<SlotStateStore | null>;
}

type ExtensionSource = Extract<ConversationViewSource, { type: "extension" }>;

interface OpenView {
  source: ExtensionSource;
  store: SlotStateStore | null;
  /** Settles when the newest attempt to open it has finished. */
  ready: Promise<void>;
  stop: () => void;
}

/**
 * Keeps the panels in the conversation live. A view opens when the window asks
 * for it and closes when it leaves the visible conversation.
 */
export class ConversationViewService {
  private readonly views = new Map<string, OpenView>();

  private readonly storage: StorageRepository;
  private readonly extensions: ExtensionViewSource;
  private readonly changed: (change: ConversationViewChange) => void;
  private readonly logger: ServiceLogger;

  constructor(
    storage: StorageRepository,
    extensions: ExtensionViewSource,
    changed: (change: ConversationViewChange) => void,
    logger: ServiceLogger,
  ) {
    this.storage = storage;
    this.extensions = extensions;
    this.changed = changed;
    this.logger = logger;
  }

  async getState(id: string): Promise<SerializedSlotState | null> {
    const view = await this.open(id);
    return view ? this.read(id, view) : null;
  }

  async execute(
    id: string,
    request: SlotActionRequest,
  ): Promise<OperationResult> {
    try {
      const store = (await this.open(id))?.store;
      if (!store)
        return {
          success: false,
          error:
            "This is no longer available. Turn its extension on to use it.",
        };
      await dispatchSlotAction(store.getState(), request);
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** An extension's views were registered or removed. */
  extensionChanged(extensionId: string): void {
    for (const [id, view] of this.views) {
      if (view.source.extensionId !== extensionId) continue;
      const ready = this.connect(id, view);
      void ready.then(() => {
        if (this.views.get(id) === view && view.ready === ready)
          this.changed({ id, state: this.read(id, view) });
      });
    }
  }

  /** Close views the conversation no longer shows. */
  retain(items: readonly ConversationItem[]): void {
    const shown = new Set(items.map(({ id }) => id));
    for (const [id, view] of this.views) {
      if (shown.has(id)) continue;
      view.stop();
      this.views.delete(id);
    }
  }

  destroy(): void {
    this.retain([]);
  }

  private async open(id: string): Promise<OpenView | null> {
    const { conversation } = await this.storage.read();
    // Another request may have opened it while storage was being read.
    let view = this.views.get(id);
    if (!view) {
      const entry = conversation.find((candidate) => candidate.id === id);
      if (
        !entry ||
        !isConversationView(entry) ||
        entry.source.type !== "extension"
      )
        return null;
      view = {
        source: entry.source,
        store: null,
        ready: Promise.resolve(),
        stop: () => {},
      };
      this.views.set(id, view);
      void this.connect(id, view);
    }
    let ready: Promise<void>;
    do {
      ready = view.ready;
      // eslint-disable-next-line react-doctor/async-await-in-loop -- The extension may restart while its view is opening.
      await ready;
    } while (ready !== view.ready);
    return view;
  }

  private connect(id: string, view: OpenView): Promise<void> {
    view.stop();
    view.stop = () => {};
    view.store = null;
    const { extensionId, viewId, params } = view.source;
    const ready: Promise<void> = this.extensions
      .openView(extensionId, viewId, params)
      .then((store) => {
        if (this.views.get(id) !== view || view.ready !== ready) {
          // Nobody will show this one. Leaving it tells the extension so.
          store?.subscribe(() => {})();
          return;
        }
        view.store = store;
        view.stop =
          store?.subscribe(() =>
            this.changed({ id, state: this.read(id, view) }),
          ) ?? (() => {});
      });
    view.ready = ready;
    return ready;
  }

  /** A panel that cannot be read is shown as unavailable until it changes. */
  private read(id: string, { store }: OpenView): SerializedSlotState | null {
    if (!store) return null;
    try {
      return serializeSlotState(store.getState());
    } catch (error) {
      this.logger.error(`Could not read conversation view '${id}'`, error);
      return null;
    }
  }
}
