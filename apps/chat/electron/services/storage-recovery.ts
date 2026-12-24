import {
  UnreadableStorageError,
  type RecoverableStorageRepository,
} from "../infrastructure/storage-repository.js";

/**
 * Makes sure saved data can be read before anything depends on it. When it
 * cannot, `ask` lets the user start with nothing saved or quit. Nothing is
 * deleted. Resolves to false when the user would rather quit.
 */
export async function prepareStorage(
  storage: RecoverableStorageRepository,
  ask: (error: UnreadableStorageError) => Promise<"start-empty" | "quit">,
): Promise<boolean> {
  try {
    await storage.read();
  } catch (error) {
    if (!(error instanceof UnreadableStorageError)) throw error;
    if ((await ask(error)) === "quit") return false;
    await storage.setAside();
    await storage.read();
  }
  return true;
}
