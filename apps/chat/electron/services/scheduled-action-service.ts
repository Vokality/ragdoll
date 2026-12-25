import {
  describeSchedule,
  scheduledAt,
  watchDeadline,
  type DeadlineWatch,
  type ExtensionHostEnvironment,
  type NotificationRequest,
} from "@vokality/ragdoll-extensions";
import type { ScheduledActionInfo } from "../../shared/scheduled-actions.js";
import type { ScheduledRunEvent } from "../domain/conversation.js";
import {
  nextRunAt,
  queueDueActions,
  queuedRuns,
  scheduledActionSchema,
  withdrawRun,
  type ScheduledAction,
} from "../domain/scheduled-action.js";
import type {
  StorageData,
  StorageRepository,
  StorageSnapshot,
} from "../infrastructure/storage-repository.js";

/** Each one costs the user a model call, so keep the list reviewable. */
const MAX_ACTIONS = 20;
const NOTIFICATION_BODY_LENGTH = 200;

export interface ScheduledActionDependencies {
  /** Start any queued turns. */
  startTurns(): Promise<void>;
  changed(): void;
  notify?(request: NotificationRequest): void;
  createId(): string;
}

/** Keeps what Lumen will do later and queues each action when it is due. */
export class ScheduledActionService {
  private watch: DeadlineWatch | undefined;
  private nextRun: number | undefined;
  /** Runs the user already knows are stuck. */
  private readonly reported = new Set<string>();

  private readonly storage: StorageRepository;
  private readonly host: Pick<
    ExtensionHostEnvironment,
    "timers" | "lifecycle" | "logger"
  >;
  private readonly dependencies: ScheduledActionDependencies;

  constructor(
    storage: StorageRepository,
    host: Pick<ExtensionHostEnvironment, "timers" | "lifecycle" | "logger">,
    dependencies: ScheduledActionDependencies,
  ) {
    this.storage = storage;
    this.host = host;
    this.dependencies = dependencies;
  }

  /** Begin watching the clock, and queue what came due while Lumen was closed. */
  async start(): Promise<void> {
    this.nextRun = nextRunAt(await this.storage.read());
    this.watch = watchDeadline(this.host, {
      next: () => this.nextRun,
      claim: async () => {
        await this.update((draft) =>
          queueDueActions(draft, Date.now(), this.dependencies.createId),
        );
        void this.dependencies.startTurns();
      },
    });
  }

  destroy(): void {
    this.watch?.stop();
  }

  async list(): Promise<ScheduledActionInfo[]> {
    const data = await this.storage.read();
    const now = Date.now();
    const queued = queuedRuns(data);
    return [...data.scheduledActions]
      .sort((a, b) => scheduledAt(a.schedule) - scheduledAt(b.schedule))
      .map(({ id, title, instructions, schedule }) => ({
        id,
        title,
        instructions,
        when: describeSchedule(
          schedule,
          now,
          queued.has(id) ? "Due" : undefined,
        ),
      }));
  }

  async find(id: string): Promise<ScheduledAction | undefined> {
    return (await this.storage.read()).scheduledActions.find(
      (action) => action.id === id,
    );
  }

  async add(input: Omit<ScheduledAction, "id">): Promise<ScheduledAction> {
    const action = scheduledActionSchema.parse({
      ...input,
      id: this.dependencies.createId(),
    });
    await this.update((draft) => {
      if (draft.scheduledActions.length >= MAX_ACTIONS)
        throw new Error(
          `Lumen can keep ${MAX_ACTIONS} scheduled actions. Cancel one first.`,
        );
      draft.scheduledActions.push(action);
    });
    return action;
  }

  /** Replace an action's details. Returns false when it is no longer scheduled. */
  async change(action: ScheduledAction): Promise<boolean> {
    const next = scheduledActionSchema.parse(action);
    let found = false;
    await this.update((draft) => {
      const index = draft.scheduledActions.findIndex(
        ({ id }) => id === next.id,
      );
      if (index === -1) return;
      withdrawRun(draft, next.id);
      draft.scheduledActions[index] = next;
      found = true;
    });
    return found;
  }

  /** Stop an action, including any repeats. Returns false when there is none. */
  async cancel(id: string): Promise<boolean> {
    let found = false;
    await this.update((draft) => {
      const kept = draft.scheduledActions.filter((action) => action.id !== id);
      found = kept.length < draft.scheduledActions.length;
      if (!found) return;
      withdrawRun(draft, id);
      draft.scheduledActions = kept;
    });
    return found;
  }

  /** Tell the user about a finished run, unless it had nothing to say. */
  async finished(run: ScheduledRunEvent, message?: string): Promise<void> {
    if (message) this.notify(run, message);
    await this.refresh();
  }

  /**
   * Notify the user that a run did not finish, and return what to show in the
   * chat window. A run that will be tried again is announced only once.
   */
  failed(run: ScheduledRunEvent, dropped: boolean): string {
    const { title } = run.payload;
    const message = dropped
      ? `Lumen stopped partway through “${title}” and won’t repeat it. Check what was done, then ask again.`
      : `Lumen couldn’t finish “${title}”. Check your API key or connection, then try again.`;
    if (dropped || !this.reported.has(run.id)) this.notify(run, message);
    this.reported.add(run.id);
    void this.refresh().catch((error: unknown) =>
      this.host.logger?.error("Could not reload scheduled actions", {
        error: String(error),
      }),
    );
    return message;
  }

  /** Follow changes made while running, or when the chat was cleared. */
  async refresh(): Promise<void> {
    this.follow(await this.storage.read());
  }

  private async update(mutator: (draft: StorageData) => void): Promise<void> {
    this.follow(await this.storage.update(mutator));
  }

  private follow(data: StorageSnapshot): void {
    this.nextRun = nextRunAt(data);
    this.watch?.refresh();
    this.dependencies.changed();
  }

  private notify({ payload }: ScheduledRunEvent, message: string): void {
    const [firstLine = message] = message.trim().split("\n", 1);
    this.dependencies.notify?.({
      title: payload.title,
      body: firstLine.slice(0, NOTIFICATION_BODY_LENGTH),
    });
  }
}
