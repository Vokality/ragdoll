import type { ElectronAPI } from "../../shared/ipc";

type Gateway = Pick<
  ElectronAPI,
  "getScheduledActions" | "cancelScheduledAction" | "onScheduledActionsChanged"
>;

/** What Lumen will do later, as Settings shows it. */
export class ScheduledActionService {
  private readonly api: Gateway;

  constructor(api: Gateway) {
    this.api = api;
  }

  list() {
    return this.api.getScheduledActions();
  }

  subscribe(callback: () => void) {
    return this.api.onScheduledActionsChanged(callback);
  }

  async cancel(id: string): Promise<void> {
    const result = await this.api.cancelScheduledAction(id);
    if (!result.success) throw new Error(result.error);
  }
}
