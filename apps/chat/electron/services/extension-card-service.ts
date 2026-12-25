import type {
  SlotChangeEvent,
  SlotInfo,
  SlotTarget,
} from "../../shared/extensions.js";
import type { SerializedSlotState } from "@vokality/ragdoll-extensions";

export interface ExtensionCardSource {
  getAllSlots(): SlotInfo[];
  getSlotState(target: SlotTarget): SerializedSlotState | null;
}

/** App-owned presentation state, independent of extension tool execution. */
export class ExtensionCardService {
  private activeCard: string | null = null;

  private readonly source: ExtensionCardSource;
  private readonly onChange: (slotId: string | null) => void;

  constructor(
    source: ExtensionCardSource,
    onChange: (slotId: string | null) => void,
  ) {
    this.source = source;
    this.onChange = onChange;
  }

  list(): Omit<SlotInfo, "instanceId">[] {
    return this.source
      .getAllSlots()
      .filter((slot) => this.isAvailable(slot))
      .map(({ instanceId: _instanceId, ...slot }) => slot);
  }

  getActive(): string | null {
    return this.activeCard;
  }

  select(slotId: string | null): void {
    if (slotId !== null && !this.has(slotId)) {
      throw new Error(
        `Card '${slotId}' is unavailable. List available cards before opening one.`,
      );
    }
    if (slotId === this.activeCard) return;
    this.activeCard = slotId;
    this.onChange(slotId);
  }

  /** Cards were added or removed. */
  reconcile(): void {
    if (this.activeCard !== null && !this.has(this.activeCard))
      this.select(null);
  }

  /** One card's content changed. */
  slotChanged({ slotId, state }: SlotChangeEvent): void {
    if (slotId === this.activeCard && !state?.visible) this.select(null);
  }

  private has(slotId: string): boolean {
    return this.source
      .getAllSlots()
      .some((slot) => slot.slotId === slotId && this.isAvailable(slot));
  }

  private isAvailable(slot: SlotInfo): boolean {
    return this.source.getSlotState(slot)?.visible === true;
  }
}
