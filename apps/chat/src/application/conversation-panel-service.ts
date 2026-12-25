import type { ConversationViewChange } from "../../shared/conversation";
import type { ElectronAPI } from "../../shared/ipc";
import {
  hydrateSlotState,
  type PanelConfig,
  type SlotActionRequest,
} from "@vokality/ragdoll-extensions/slots";
import { OnScreenStore } from "./on-screen-store";

export type ConversationPanelGateway = Pick<
  ElectronAPI,
  "getConversationView" | "executeViewAction" | "onConversationViewChanged"
>;

export type ConversationPanel =
  | { status: "loading" }
  | { status: "ready"; panel: PanelConfig }
  /** The extension is off, or what the panel showed no longer exists. */
  | { status: "unavailable" };

/** Live panels in the conversation. Each one loads while it is on screen. */
export class ConversationPanelService {
  private readonly panels: OnScreenStore<ConversationPanel>;

  private readonly api: ConversationPanelGateway;
  private readonly reportError: (error: unknown) => void;

  constructor(
    api: ConversationPanelGateway,
    reportError: (error: unknown) => void,
  ) {
    this.api = api;
    this.reportError = reportError;
    this.panels = new OnScreenStore({
      initial: { status: "loading" },
      load: (id) => this.read(id),
      listen: () =>
        api.onConversationViewChanged(({ id, state }) =>
          this.panels.set(id, this.hydrate(id, state)),
        ),
      // An update that arrived first is newer than the read.
      canReplace: ({ status }) => status === "loading",
    });
  }

  getSnapshot(id: string): ConversationPanel {
    return this.panels.get(id);
  }

  subscribe(id: string, listener: () => void): () => void {
    return this.panels.subscribe(id, listener);
  }

  private async read(id: string): Promise<ConversationPanel> {
    try {
      return this.hydrate(id, await this.api.getConversationView(id));
    } catch (error) {
      this.reportError(error);
      return { status: "unavailable" };
    }
  }

  private hydrate(
    id: string,
    state: ConversationViewChange["state"],
  ): ConversationPanel {
    if (!state) return { status: "unavailable" };
    try {
      const { panel } = hydrateSlotState(state, (request) =>
        this.execute(id, request),
      );
      return { status: "ready", panel };
    } catch (error) {
      this.reportError(error);
      return { status: "unavailable" };
    }
  }

  /** The panel shows a rejected action beside the control that caused it. */
  private async execute(id: string, request: SlotActionRequest): Promise<void> {
    const result = await this.api.executeViewAction(id, request);
    if (!result.success) throw new Error(result.error);
  }
}
