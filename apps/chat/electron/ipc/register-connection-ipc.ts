import { catalogSearchSchema } from "../../shared/connection-catalog.js";
import { searchConnectionCatalog } from "../services/connection-catalog.js";
import { IPC_CHANNELS } from "../../shared/ipc.js";
import { connectionSaveSchema } from "../../shared/connections.js";
import { z } from "zod";
import type { ConnectionService } from "../services/connection-service.js";
import type { IpcRegistrar } from "./registrar.js";

export function registerConnectionIpc(
  ipc: IpcRegistrar,
  connections: ConnectionService,
): void {
  ipc.handle(IPC_CHANNELS.searchConnectionCatalog, (_event, input) =>
    searchConnectionCatalog(catalogSearchSchema.parse(input)),
  );
  const id = z.uuid();
  ipc.handle(IPC_CHANNELS.getConnections, () => connections.list());
  ipc.handle(IPC_CHANNELS.saveConnection, (_event, input: unknown) =>
    connections.save(connectionSaveSchema.parse(input)),
  );
  ipc.handle(IPC_CHANNELS.connectConnection, (_event, value: unknown) =>
    connections.connect(id.parse(value)),
  );
  ipc.handle(IPC_CHANNELS.disconnectConnection, (_event, value: unknown) =>
    connections.disconnect(id.parse(value)),
  );
  ipc.handle(
    IPC_CHANNELS.setConnectionEnabled,
    (_event, value: unknown, enabled: unknown) =>
      connections.setEnabled(id.parse(value), z.boolean().parse(enabled)),
  );
  ipc.handle(IPC_CHANNELS.removeConnection, (_event, value: unknown) =>
    connections.remove(id.parse(value)),
  );
  ipc.handle(IPC_CHANNELS.resetConnectionApprovals, (_event, value: unknown) =>
    connections.resetApprovals(id.parse(value)),
  );
}
