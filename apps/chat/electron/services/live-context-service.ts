import {
  describePanel,
  formatLiveContext,
  type LiveContextSource,
} from "../domain/live-context.js";
import type { ExtensionCardSource } from "./extension-card-service.js";
import type { ServiceLogger } from "./service-logger.js";

export interface LiveContextExtensions extends ExtensionCardSource {
  getStateChannels(): {
    extensionId: string;
    channelId: string;
    description?: string;
    getState(): unknown;
  }[];
}

/** Describes what the user can see right now, read fresh for every turn. */
export class LiveContextService {
  private readonly extensions: LiveContextExtensions;
  private readonly cards: { getActive(): string | null };
  private readonly apps: { getContexts(): LiveContextSource[] };
  private readonly logger: ServiceLogger;

  constructor(
    extensions: LiveContextExtensions,
    cards: { getActive(): string | null },
    apps: { getContexts(): LiveContextSource[] },
    logger: ServiceLogger,
  ) {
    this.extensions = extensions;
    this.cards = cards;
    this.apps = apps;
    this.logger = logger;
  }

  async describe(): Promise<string> {
    const channels = await this.channels();
    return formatLiveContext([
      ...this.openCard(),
      ...this.apps.getContexts(),
      ...channels,
    ]);
  }

  private openCard(): LiveContextSource[] {
    const active = this.cards.getActive();
    const slot = this.extensions
      .getAllSlots()
      .find(({ slotId }) => slotId === active);
    if (!slot) return [];
    const state = this.extensions.getSlotState(slot);
    return state
      ? [
          {
            label: `Open card: ${slot.label}`,
            json: JSON.stringify(describePanel(state.panel)),
          },
        ]
      : [];
  }

  private async channels(): Promise<LiveContextSource[]> {
    const sources = await Promise.all(
      this.extensions.getStateChannels().map(async (channel) => {
        try {
          const state = await channel.getState();
          // Undefined when the extension reports nothing JSON can hold.
          const json: string | undefined = JSON.stringify(state);
          return json === undefined
            ? []
            : [{ label: channel.description ?? channel.channelId, json }];
        } catch (error) {
          this.logger.error(
            `Could not read live state '${channel.channelId}'`,
            error,
          );
          return [];
        }
      }),
    );
    return sources.flat();
  }
}
