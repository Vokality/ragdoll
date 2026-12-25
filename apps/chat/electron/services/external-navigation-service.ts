import { isLoopbackHost } from "../../shared/connections.js";
import type { OperationResult } from "../../shared/operation.js";

export class ExternalNavigationService {
  private readonly openUrl: (url: string) => Promise<void>;

  constructor(openUrl: (url: string) => Promise<void>) {
    this.openUrl = openUrl;
  }

  /**
   * `allowLoopbackHttp` is for sign-in pages of MCP servers running on this
   * machine, which connections may use over plain HTTP.
   */
  async open(
    url: string,
    options: { allowLoopbackHttp?: boolean } = {},
  ): Promise<OperationResult> {
    try {
      const parsed = new URL(url);
      const loopbackHttp =
        options.allowLoopbackHttp === true &&
        parsed.protocol === "http:" &&
        isLoopbackHost(parsed.hostname);
      if (parsed.protocol !== "https:" && !loopbackHttp) {
        return { success: false, error: "Only HTTPS URLs may be opened" };
      }
      await this.openUrl(parsed.toString());
      return { success: true };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
