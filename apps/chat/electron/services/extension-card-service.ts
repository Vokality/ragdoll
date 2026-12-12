import type { SlotInfo, SlotTarget } from "../../shared/extensions.js";
import type { SerializedSlotState } from "@vokality/ragdoll-extensions";

export interface ExtensionCardSource {
  getAllSlots(): SlotInfo[];
  getSlotState(target: SlotTarget): SerializedSlotState | null;
}

/** App-owned presentation state, independent of extension tool execution. */
export class ExtensionCardService {
  private activeCard: string | null = null;

  constructor(
    private readonly source: ExtensionCardSource,
    private readonly onChange: (slotId: string | null) => void,
  ) {}

  list(): Omit<SlotInfo, "instanceId">[] {
    return this.source
      .getAllSlots()
      .filter((slot) => this.source.getSlotState(slot)?.visible === true)
      .map(({ instanceId: _instanceId, ...slot }) => slot);
  }

  getActive(): string | null {
    return this.activeCard;
  }

  select(slotId: string | null): void {
    if (
      slotId !== null &&
      !this.list().some((slot) => slot.slotId === slotId)
    ) {
      throw new Error(
        `Card '${slotId}' is unavailable. List available cards before opening one.`,
      );
    }
    if (slotId === this.activeCard) return;
    this.activeCard = slotId;
    this.onChange(slotId);
  }

  reconcile(): void {
    if (
      this.activeCard !== null &&
      !this.list().some((slot) => slot.slotId === this.activeCard)
    ) {
      this.select(null);
    }
  }
}
