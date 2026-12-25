import type { CatalogSearch } from "../../shared/connection-catalog";
import type { ElectronAPI } from "../../shared/ipc";
import type { ConnectionSave } from "../../shared/connections";
import type { OperationResult } from "../../shared/operation";

export type ConnectionGateway = Pick<
  ElectronAPI,
  | "searchConnectionCatalog"
  | "getConnections"
  | "saveConnection"
  | "connectConnection"
  | "disconnectConnection"
  | "setConnectionEnabled"
  | "removeConnection"
  | "resetConnectionApprovals"
  | "onConnectionsChanged"
>;
export class ConnectionManagementService {
  private readonly api: ConnectionGateway;

  constructor(api: ConnectionGateway) {
    this.api = api;
  }
  searchCatalog(search: CatalogSearch) {
    return this.api.searchConnectionCatalog(search);
  }
  list() {
    return this.api.getConnections();
  }
  subscribe(callback: () => void) {
    return this.api.onConnectionsChanged(callback);
  }
  save(input: ConnectionSave) {
    return this.api.saveConnection(input);
  }
  connect(id: string) {
    return this.checked(this.api.connectConnection(id));
  }
  disconnect(id: string) {
    return this.checked(this.api.disconnectConnection(id));
  }
  enable(id: string, enabled: boolean) {
    return this.checked(this.api.setConnectionEnabled(id, enabled));
  }
  remove(id: string) {
    return this.checked(this.api.removeConnection(id));
  }
  resetApprovals(id: string) {
    return this.checked(this.api.resetConnectionApprovals(id));
  }
  private async checked(operation: Promise<OperationResult>): Promise<void> {
    const result = await operation;
    if (!result.success) throw new Error(result.error);
  }
}
