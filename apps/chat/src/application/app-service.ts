import type { ElectronAPI } from "../../shared/ipc";

export type AppGateway = Pick<ElectronAPI, "hasApiKey">;

export type AppState = "loading" | "setup-api-key" | "ready";

export class AppService {
  private readonly api: AppGateway;

  constructor(api: AppGateway) {
    this.api = api;
  }

  async resolveInitialState(): Promise<AppState> {
    return (await this.api.hasApiKey()) ? "ready" : "setup-api-key";
  }
}
