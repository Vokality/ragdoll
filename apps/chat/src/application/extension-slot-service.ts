import type { ElectronAPI } from "../../shared/ipc";
import type {
  SlotChangeEvent,
  SlotInfo,
  SlotTarget,
} from "../../shared/extensions";
import {
  createSlotState,
  hydrateSlotState,
  type MutableSlotStateStore,
  type SerializedSlotState,
  type SlotActionRequest,
} from "@vokality/ragdoll-extensions/slots";
import type { ExtensionUISlot } from "@vokality/ragdoll-extensions/ui";

export type ExtensionSlotGateway = Pick<
  ElectronAPI,
  | "getActiveExtensionCard"
  | "selectExtensionCard"
  | "onActiveExtensionCardChanged"
  | "executeSlotAction"
  | "getExtensionSlots"
  | "getSlotState"
  | "onExtensionSlotsChanged"
  | "onSlotStateChanged"
>;

interface SlotBinding {
  info: SlotInfo;
  slot?: ExtensionUISlot & { state: MutableSlotStateStore };
}

function targetOf({ slotId, instanceId }: SlotTarget): SlotTarget {
  return { slotId, instanceId };
}

function slotInstanceKey(slotId: string, instanceId: string): string {
  return `${slotId}\0${instanceId}`;
}

export class ExtensionSlotService {
  private bindings = new Map<string, SlotBinding>();
  private readonly listeners = new Set<() => void>();
  private slots: ExtensionUISlot[] = [];
  private unsubscribe: (() => void) | null = null;
  private unsubscribeFromSlotChanges: (() => void) | null = null;
  private activeCard: string | null = null;
  private selectionRevision = 0;
  private unsubscribeFromSelection: (() => void) | null = null;
  private generation = 0;
  private loadRevision = 0;
  private startPromise: Promise<void> | null = null;
  private loadingStates: Map<string, SlotChangeEvent> | null = null;

  private readonly api: ExtensionSlotGateway;
  private readonly reportError: (error: unknown) => void;

  constructor(
    api: ExtensionSlotGateway,
    reportError: (error: unknown) => void,
  ) {
    this.api = api;
    this.reportError = reportError;
  }

  readonly getActiveCardSnapshot = (): string | null => this.activeCard;

  readonly selectCard = async (slotId: string | null): Promise<void> => {
    try {
      const result = await this.api.selectExtensionCard(slotId);
      if (!result.success) throw new Error(result.error);
    } catch (error) {
      this.reportError(error);
    }
  };

  readonly getSnapshot = (): ExtensionUISlot[] => this.slots;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  start(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    const generation = ++this.generation;
    this.unsubscribeFromSelection = this.api.onActiveExtensionCardChanged(
      (slotId) => {
        if (generation !== this.generation) return;
        this.selectionRevision++;
        this.activeCard = slotId;
        for (const listener of this.listeners) listener();
      },
    );
    this.unsubscribe = this.api.onSlotStateChanged((event) => {
      if (generation !== this.generation) return;
      this.loadingStates?.set(
        slotInstanceKey(event.slotId, event.instanceId),
        event,
      );
      const binding = this.bindings.get(event.slotId);
      if (!binding || binding.info.instanceId !== event.instanceId) return;
      const previous = binding.slot;
      this.applyState(binding, event.state);
      if (previous !== binding.slot) this.publishSlots();
    });
    this.unsubscribeFromSlotChanges = this.api.onExtensionSlotsChanged(() => {
      void this.reload(generation);
    });
    const revision = ++this.loadRevision;
    this.startPromise = this.load(generation, revision).catch(
      (error: unknown) => {
        if (generation !== this.generation || revision !== this.loadRevision)
          return;
        this.stop();
        this.reportError(error);
      },
    );
    return this.startPromise;
  }

  stop(): void {
    this.generation++;
    this.loadRevision++;
    this.unsubscribeFromSelection?.();
    this.unsubscribeFromSelection = null;
    this.activeCard = null;
    this.unsubscribe?.();
    this.unsubscribeFromSlotChanges?.();
    this.unsubscribe = null;
    this.unsubscribeFromSlotChanges = null;
    this.startPromise = null;
    this.bindings.clear();
    this.loadingStates = null;
    this.slots = [];
  }

  private async load(generation: number, revision: number): Promise<void> {
    const updates = new Map<string, SlotChangeEvent>();
    this.loadingStates = updates;
    try {
      const selectionRevision = this.selectionRevision;
      const [metadata, activeCard] = await Promise.all([
        this.api.getExtensionSlots(),
        this.api.getActiveExtensionCard(),
      ]);
      if (generation !== this.generation || revision !== this.loadRevision)
        return;
      const next = new Map<string, SlotBinding>();
      const missing: SlotBinding[] = [];
      for (const info of metadata) {
        if (next.has(info.slotId))
          throw new Error(`Duplicate slot id: ${info.slotId}`);
        const current = this.bindings.get(info.slotId);
        const binding =
          current?.info.instanceId === info.instanceId ? current : { info };
        next.set(info.slotId, binding);
        if (!binding.slot) missing.push(binding);
      }
      // Existing registrations already receive live updates. Fetch only new
      // or failed cards and let a valid update win over an older read.
      const snapshots = await Promise.allSettled(
        missing.map(({ info }) => this.api.getSlotState(targetOf(info))),
      );
      if (generation !== this.generation || revision !== this.loadRevision)
        return;
      snapshots.forEach((snapshot, index) => {
        const binding = missing[index]!;
        const { slotId, instanceId } = binding.info;
        const update = updates.get(slotInstanceKey(slotId, instanceId));
        if (update) this.applyState(binding, update.state);
        else if (snapshot.status === "rejected")
          this.reportError(snapshot.reason);
        else if (snapshot.value) this.applyState(binding, snapshot.value);
        else this.reportError(new Error(`Missing state for slot: ${slotId}`));
      });
      this.bindings = next;
      if (selectionRevision === this.selectionRevision)
        this.activeCard = activeCard;
      this.publishSlots();
    } finally {
      if (this.loadingStates === updates) this.loadingStates = null;
    }
  }

  private async reload(generation: number): Promise<void> {
    if (generation !== this.generation) return;
    const revision = ++this.loadRevision;
    try {
      await this.load(generation, revision);
    } catch (error) {
      if (generation === this.generation && revision === this.loadRevision)
        this.reportError(error);
    }
  }

  private applyState(
    binding: SlotBinding,
    snapshot: SerializedSlotState | null,
  ) {
    if (!snapshot) {
      binding.slot = undefined;
      return;
    }
    const target = targetOf(binding.info);
    try {
      const state = hydrateSlotState(snapshot, (request) =>
        this.executeAction(target, request),
      );
      if (binding.slot) binding.slot.state.replaceState(state);
      else {
        const { slotId, label, icon, priority } = binding.info;
        binding.slot = {
          id: slotId,
          label,
          icon,
          priority,
          suggestion: binding.info.suggestion,
          state: createSlotState(state, this.reportError),
        };
      }
    } catch (error) {
      // Keep the registration so its next valid state can restore this card.
      binding.slot = undefined;
      this.reportError(error);
    }
  }

  private publishSlots() {
    this.slots = [];
    for (const { slot } of this.bindings.values()) {
      if (slot) this.slots.push(slot);
    }
    for (const listener of this.listeners) listener();
  }

  private executeAction(
    target: SlotTarget,
    request: SlotActionRequest,
  ): Promise<void> {
    return this.api
      .executeSlotAction(target, request)
      .then((result) => {
        if (!result.success) throw new Error(result.error);
      })
      .catch((error) => {
        this.reportError(error);
        throw error;
      });
  }
}
