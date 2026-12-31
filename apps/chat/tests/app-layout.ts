import { createExtension as createGarden } from "@vokality/ragdoll-extension-garden";
import { companionHost } from "../../../packages/ragdoll-extensions/tests/companion-host.ts";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  dispatchSlotAction,
  serializeSlotState,
  slotActionRequestSchema,
  type MutableSlotStateStore,
  type PanelConfig,
  type PresetIconName,
} from "@vokality/ragdoll-extensions/slots";
import { createSlotState } from "@vokality/ragdoll-extensions/ui";
import type {
  ChatMessageDto,
  ChatRequest,
  ConversationItem,
  RetryReply,
} from "../shared/conversation.ts";
import type { ToolActivity } from "../shared/extensions.ts";
import type { HostPresentation } from "../shared/host-presentation.ts";
import type { ModelProviderInfo } from "../shared/model-provider.ts";
import type { ExperienceSnapshot } from "../shared/profile.ts";
import { App } from "../src/App.tsx";
import type { AppUpdate } from "../shared/app-update.ts";
import type { RendererServices } from "../src/application/renderer-services.ts";
import { SetupService } from "../src/application/setup-service.ts";
import { LoadingScreen } from "../src/components/loading-screen.tsx";
import { ChatScreen } from "../src/screens/chat-screen.tsx";
import { SetupScreen } from "../src/screens/setup-screen.tsx";
import "../src/styles/global.css";
import {
  createFakeElectronAPI,
  createFakeRendererServices,
  mustElement,
  mustQuery,
  runScenarios,
} from "./fixture-fakes.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const noop = (): void => {};
const reportError = (error: unknown): never => {
  throw error;
};

interface Store<T> {
  getSnapshot(): T;
  subscribe(fn: () => void): () => void;
  set(next: T): void;
}

function store<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    set: (next) => {
      value = next;
      listeners.forEach((fn) => fn());
    },
  };
}

function check(condition: unknown, msg: string): void {
  if (!condition) throw new Error(msg);
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const firstMessage: ChatMessageDto = {
  id: "app-layout-1",
  role: "user",
  content: "Help me plan a focused morning.",
};
const secondMessage: ChatMessageDto = {
  id: "app-layout-2",
  role: "assistant",
  content:
    "Start with the proposal, then take a short break.\n\n- Review the notes\n- Draft the outline\n- Send it when you’re ready",
};
const messages: ChatMessageDto[] = [firstMessage, secondMessage];

interface FixtureSlotSpec {
  id: string;
  label: string;
  icon: PresetIconName;
  panel: PanelConfig;
}

interface FixtureSlot {
  id: string;
  label: string;
  icon: PresetIconName;
  priority: number;
  state: MutableSlotStateStore;
}

function createFixtureSlotSpecs(
  gardenPanel: PanelConfig,
  onCommitHabit: (name: string) => void,
): FixtureSlotSpec[] {
  return [
    {
      id: "tasks.main",
      label: "Tasks",
      icon: "checklist",
      panel: {
        type: "list",
        title: "Tasks",
        items: Array.from({ length: 12 }, (_, i) => ({
          id: String(i),
          label:
            i === 0
              ? "Review the architecture notes and prepare the implementation proposal"
              : "Morning task " + i,
          checkable: true,
          checked: i === 2,
          sublabel: i === 1 ? "Waiting for a reply" : undefined,
          onClick: i === 2 ? undefined : noop,
          onToggle: noop,
        })),
        actions: [{ id: "add", label: "Add task", onClick: noop }],
      },
    },
    {
      id: "pomodoro.main",
      label: "Timer",
      icon: "timer",
      panel: {
        type: "list",
        title: "Focus Timer",
        status: { label: "Ready to focus", tone: "default" },
        items: [{ id: "time", label: "25 min", sublabel: "Focus session" }],
        actions: [
          {
            id: "start",
            label: "Start Focus",
            variant: "primary",
            onClick: noop,
          },
        ],
      },
    },
    {
      id: "game.main",
      label: "Game",
      icon: "grid",
      panel: {
        type: "grid",
        title: "Tic-Tac-Toe",
        columns: 3,
        cells: Array.from({ length: 9 }, (_, i) => ({
          id: String(i),
          label: i % 2 ? "X" : "O",
          onClick: noop,
        })),
        actions: [{ id: "new", label: "New game", onClick: noop }],
      },
    },
    {
      id: "cards.main",
      label: "Cards",
      icon: "bookmark",
      panel: {
        type: "cards",
        title: "Spanish vocabulary",
        progress: { current: 2, total: 12, label: "Review" },
        card: {
          id: "card",
          attemptId: "one",
          front:
            "How would you ask a friend to join you for a walk tomorrow morning?",
          back: "¿Quieres dar un paseo mañana por la mañana?",
          face: "front",
        },
        answerInput: { id: "one" },
        onSubmitAnswer: noop,
        actions: [{ id: "end", label: "End", onClick: noop }],
      },
    },
    {
      id: "canvas.main",
      label: "Canvas",
      icon: "canvas",
      panel: {
        type: "canvas",
        title: "Canvas",
        document: {
          title: "Morning sketch",
          width: 640,
          height: 480,
          background: "#dceaf3",
          elements: [],
        },
      },
    },
    {
      id: "notes.main",
      label: "Notes",
      icon: "notebook",
      panel: {
        type: "list",
        title: "Notes",
        items: [
          {
            id: "project",
            label:
              "A long project note title that should wrap neatly inside the card",
            sublabel: "Review the proposal before the next meeting",
            onClick: noop,
          },
        ],
      },
    },
    {
      id: "habits.main",
      label: "Habits",
      icon: "habit",
      panel: {
        type: "list",
        title: "Habit companion",
        status: { label: "Start small" },
        entry: {
          id: "new-habit",
          label: "Add",
          placeholder: "New daily habit",
          maxLength: 72,
        },
        onSubmit: async (name) => {
          if (name === "Walk") throw new Error("Already added");
          onCommitHabit(name);
        },
        emptyMessage:
          "Try “Stretch for 5 minutes”. Select a habit to change its schedule.",
      },
    },
    {
      id: "garden.main",
      label: "Virtual garden",
      icon: "sprout",
      panel: gardenPanel,
    },
    {
      id: "weather-companion.main",
      label: "Weather",
      icon: "forecast",
      panel: {
        type: "list",
        title: "Weather",
        status: { label: "Paris, Île-de-France, France" },
        scene: {
          sky: "rain",
          night: false,
          caption: { label: "19°C · Rain", detail: "10:00 local time" },
        },
        items: [
          {
            id: "now",
            label: "14°C to 22°C",
            sublabel: "Sunrise 06:00 · Sunset 18:00",
          },
        ],
        actions: ["Places", "°F", "Refresh"].map((label) => ({
          id: label,
          label,
          onClick: noop,
        })),
      },
    },
    {
      id: "daily-briefing.main",
      label: "Daily briefing",
      icon: "briefing",
      panel: {
        type: "list",
        title: "Daily briefing",
        status: { label: "Good morning · Sat, Dec 12" },
        items: [
          {
            id: "tasks",
            label: "Tasks",
            sublabel: "2 open · Review the proposal",
          },
        ],
        actions: [{ id: "morning", label: "Remind me at 8 am", onClick: noop }],
      },
    },
    {
      id: "working-list.main",
      label: "Lists",
      icon: "list",
      panel: { type: "list", title: "Shopping", items: [] },
    },
  ];
}

interface AppLayoutHarness {
  conversation: Store<ConversationItem[]>;
  requests: ChatRequest[];
  experienceState: Store<ExperienceSnapshot>;
  presentation: Store<HostPresentation>;
  activity: Store<ToolActivity | null>;
  notificationsBlocked: Store<boolean>;
  appUpdate: Store<AppUpdate>;
  appliedUpdates: string[];
  stoppedExtension: Store<string | null>;
  selection: Store<string | null>;
  slots: FixtureSlot[];
  ids: string[];
  services: RendererServices;
  readonly starts: number;
  readonly committedHabit: string;
  setPendingSend(next: Promise<void> | null): void;
  setCancelError(next: string | null): void;
  render(screen: string): Promise<void>;
  renderApp(): Promise<void>;
  dispose(): Promise<void>;
}

async function createAppLayoutHarness(): Promise<AppLayoutHarness> {
  const conversation = store<ConversationItem[]>(messages);
  const requests: ChatRequest[] = [];
  let pendingSend: Promise<void> | null = null;
  let cancelError: string | null = null;

  const experienceState = store<ExperienceSnapshot>({
    profile: {
      name: "Sam",
      nameDeclined: false,
      longTermSummary: null,
      notes: [
        {
          id: crypto.randomUUID(),
          text: "Prefers quiet mornings",
          tier: "working",
          createdAt: 1,
          lastUsedAt: 1,
        },
      ],
      checkInsEnabled: true,
      revision: 0,
    },
    needsFirstAction: true,
    busy: false,
    error: null,
  });
  const presentation = store<HostPresentation>({
    offline: false,
    motion: "full",
  });
  const activity = store<ToolActivity | null>(null);
  const notificationsBlocked = store<boolean>(false);
  const appUpdate = store<AppUpdate>({ status: "idle", installed: "1.0.0" });
  const appliedUpdates: string[] = [];
  const stoppedExtension = store<string | null>(null);
  let starts = 0;

  const gardenHost = companionHost();
  gardenHost.saved.set("state", { growth: 8, recent: [] });
  const garden = await gardenHost.start(createGarden());
  let committedHabit = "";

  const slotSpecs = createFixtureSlotSpecs(garden.scenePanel(), (name) => {
    committedHabit = name;
  });

  const slots: FixtureSlot[] = slotSpecs.map(
    ({ id, label, icon, panel }, i) => ({
      id,
      label,
      icon,
      priority: i,
      state: createSlotState(
        { visible: true, badge: null, panel },
        reportError,
      ),
    }),
  );
  const ids = slots.map((slot) => slot.id);
  const slotById = new Map(slots.map((slot) => [slot.id, slot]));

  const gardenSlot = slotById.get("garden.main");
  if (!gardenSlot) throw new Error("Missing garden.main slot");
  const unsubscribeGarden = garden.subscribe(() =>
    gardenSlot.state.setPanel(garden.scenePanel()),
  );

  const selection = store<string | null>(null);
  const providers: ModelProviderInfo[] = [
    {
      id: "openai",
      name: "OpenAI",
      model: "Example",
      apiKeyUrl: "https://platform.openai.com/api-keys",
      keyPlaceholder: "sk-…",
      configured: true,
      selected: true,
    },
  ];

  const services = createFakeRendererServices(
    { reportError },
    {
      getHostPresentation: async () => presentation.getSnapshot(),
      onHostPresentationChanged: (callback) =>
        presentation.subscribe(() => callback(presentation.getSnapshot())),
      getToolActivity: async () => activity.getSnapshot(),
      onToolActivityChanged: (callback) =>
        activity.subscribe(() => callback(activity.getSnapshot())),
      getNotificationsBlocked: async () => notificationsBlocked.getSnapshot(),
      getAppUpdate: async () => appUpdate.getSnapshot(),
      onAppUpdateChanged: (callback) =>
        appUpdate.subscribe(() => callback(appUpdate.getSnapshot())),
      checkAppUpdate: async () =>
        appUpdate.set({ status: "checking", installed: "1.0.0" }),
      applyAppUpdate: async (version) => {
        appliedUpdates.push(version);
      },
      onNotificationsBlockedChanged: (callback) =>
        notificationsBlocked.subscribe(() =>
          callback(notificationsBlocked.getSnapshot()),
        ),
      getStoppedExtension: async () => stoppedExtension.getSnapshot(),
      onStoppedExtensionChanged: (callback) =>
        stoppedExtension.subscribe(() =>
          callback(stoppedExtension.getSnapshot()),
        ),
      getExperience: async () => experienceState.getSnapshot(),
      beginExperience: async () => {
        starts++;
      },
      onExperienceChanged: (callback) => experienceState.subscribe(callback),
      getConversation: async () => conversation.getSnapshot(),
      onConversationChanged: (callback) =>
        conversation.subscribe(() => callback(conversation.getSnapshot())),
      sendMessage: async (request) => {
        requests.push(request);
        if (pendingSend) await pendingSend;
        return { success: true };
      },
      cancelMessage: async () =>
        cancelError
          ? { success: false, error: cancelError }
          : { success: true },
      getModelProviders: async () => providers,
      getActiveExtensionCard: async () => selection.getSnapshot(),
      selectExtensionCard: async (slotId) => {
        selection.set(slotId);
        return { success: true };
      },
      onActiveExtensionCardChanged: (callback) =>
        selection.subscribe(() => callback(selection.getSnapshot())),
      getExtensionSlots: async () =>
        slots.map((slot) => ({
          slotId: slot.id,
          instanceId: slot.id,
          extensionId: slot.id,
          label: slot.label,
          icon: slot.icon,
          priority: slot.priority,
        })),
      getSlotState: async ({ slotId }) => {
        const slot = slotById.get(slotId);
        return slot ? serializeSlotState(slot.state.getState()) : null;
      },
      onSlotStateChanged: (callback) => {
        const unsubscribes = slots.map((slot) =>
          slot.state.subscribe(() =>
            callback({
              slotId: slot.id,
              instanceId: slot.id,
              extensionId: slot.id,
              state: serializeSlotState(slot.state.getState()),
            }),
          ),
        );
        return () => {
          for (const unsubscribe of unsubscribes) unsubscribe();
        };
      },
      executeSlotAction: async ({ slotId }, request) => {
        const slot = slotById.get(slotId);
        if (!slot) return { success: false, error: `Missing slot: ${slotId}` };
        try {
          await dispatchSlotAction(
            slot.state.getState(),
            slotActionRequestSchema.parse(request),
          );
          return { success: true };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      },
    },
  );

  const previewSetupService = new SetupService(
    createFakeElectronAPI({
      getModelProviders: async () => providers,
      validateApiKey: async () => ({
        valid: false,
        error: "The key could not be verified. Check it and try again.",
      }),
      openExternal: async () => ({ success: true }),
    }),
  );

  await services.chat.start();
  const root = createRoot(mustElement("root"));

  const render = async (screen: string): Promise<void> =>
    act(async () =>
      root.render(
        screen === "setup"
          ? React.createElement(SetupScreen, {
              service: previewSetupService,
              onComplete: noop,
              onBack: noop,
              reportError,
            })
          : screen === "loading"
            ? React.createElement(LoadingScreen)
            : React.createElement(ChatScreen, {
                chatService: services.chat,
                experience: services.experience,
                characterCommands: services.characterCommands,
                extensionSlots: services.extensionSlots,
                conversationPanels: services.conversationPanels,
                conversationApps: services.conversationApps,
                draftMaterials: services.draftMaterials,
                extensions: services.extensions,
                connections: services.connections,
                scheduled: services.scheduled,
                onConfigureProvider: noop,
                reportError,
              }),
      ),
    );

  const renderApp = async (): Promise<void> =>
    act(async () => root.render(React.createElement(App, { services })));

  const dispose = async (): Promise<void> => {
    try {
      mustElement("root").style.width = "";
      await act(async () => root.unmount());
    } finally {
      unsubscribeGarden();
      try {
        await garden.stop?.();
      } finally {
        services.chat.stop();
      }
    }
  };

  return {
    conversation,
    requests,
    experienceState,
    presentation,
    activity,
    notificationsBlocked,
    appUpdate,
    appliedUpdates,
    stoppedExtension,
    selection,
    slots,
    ids,
    services,
    get starts() {
      return starts;
    },
    get committedHabit() {
      return committedHabit;
    },
    setPendingSend(next) {
      pendingSend = next;
    },
    setCancelError(next) {
      cancelError = next;
    },
    render,
    renderApp,
    dispose,
  };
}

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
};

const bounds = (selector: string): DOMRect =>
  mustQuery(selector).getBoundingClientRect();

const setFieldValue = async (
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> => {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (!setter) {
    throw new Error(
      element instanceof HTMLTextAreaElement
        ? "Missing textarea value setter"
        : "Missing input value setter",
    );
  }
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const inspect = (): void => {
  const header = bounds(".chat-header");
  const composer = bounds(".chat-input-form");
  const conversationBounds = bounds(".conversation-scroller");
  const stage = bounds(".character-stage");
  check(
    conversationBounds.height >= 99,
    "Conversation collapsed at compact size: " + conversationBounds.height,
  );
  check(
    conversationBounds.bottom <= composer.top + 1,
    "Conversation overlaps composer",
  );
  check(
    stage.bottom <= conversationBounds.top + 1,
    "Card overlaps conversation",
  );
  check(composer.bottom <= innerHeight + 1, "Composer clipped below window");
  check(header.height < 110, "Toolbar wraps and consumes conversation space");
  check(
    document.documentElement.scrollWidth <= innerWidth,
    "App overflows horizontally",
  );
  const panel = document.querySelector(".inline-slot-panel");
  if (panel) {
    const footer = panel.querySelector("footer");
    if (footer)
      check(
        footer.getBoundingClientRect().bottom <= stage.bottom + 1,
        "Panel footer clipped",
      );
  }
};

try {
  const preview = new URLSearchParams(location.search).get("preview");
  if (preview) {
    const harness = await createAppLayoutHarness();
    await harness.render(preview);
    if (harness.ids.includes(preview)) {
      await act(async () => harness.selection.set(preview));
    }
    Reflect.set(globalThis, "layoutPreview", {
      slots: harness.slots,
      chat: harness.services.chat,
      experience: harness.services.experience,
      selection: harness.selection,
      render: harness.render,
      presentation: harness.presentation,
      appUpdate: harness.appUpdate,
    });
  } else {
    await runScenarios([
      [
        "connection editor keeps keyboard focus and errors above the save bar",
        async () => {
          const harness = await createAppLayoutHarness();
          try {
            await harness.render("chat");
            await settle();
            for (const selector of [
              '[aria-label="Open settings"]',
              '[data-settings-page="connections"]',
              ".marketplace-header button",
            ]) {
              await act(async () =>
                mustQuery<HTMLButtonElement>(selector).click(),
              );
            }
            const form = mustQuery<HTMLFormElement>(".connection-editor");
            const advanced = mustQuery<HTMLElement>("summary", form);
            advanced.focus();
            await settle();
            check(
              document.activeElement === advanced &&
                advanced.getBoundingClientRect().bottom <=
                  bounds(".settings-form-actions").top,
              "Save bar hid focused sign-in settings",
            );
            await setFieldValue(
              mustQuery<HTMLInputElement>("input", form),
              "Docs",
            );
            const url = mustQuery<HTMLInputElement>('input[type="url"]', form);
            await setFieldValue(url, "http://example.com/mcp");
            await act(async () => form.requestSubmit());
            await settle();
            const alert = bounds('.connection-editor [role="alert"]');
            check(
              alert.top >= bounds(".modal-body").top &&
                alert.bottom <= bounds(".settings-form-actions").top &&
                url.value === "http://example.com/mcp",
              "Invalid address was cleared or its error was out of view",
            );
          } finally {
            await harness.dispose();
          }
        },
      ],
      [
        "app update status, retry, download and restart",
        async () => {
          const harness = await createAppLayoutHarness();
          try {
            await harness.render("chat");
            await settle();
            const settings = mustQuery<HTMLButtonElement>(
              '[aria-label="Open settings"]',
            );
            settings.focus();
            await act(async () => settings.click());
            const section = mustQuery<HTMLElement>(".app-update");
            const action = mustQuery<HTMLButtonElement>("button", section);
            const set = async (update: AppUpdate) =>
              act(async () => harness.appUpdate.set(update));
            const installed = "1.0.0";
            const version = "2.0.0";
            check(
              section.textContent.includes(installed),
              "Installed version missing",
            );
            await act(async () => action.click());
            check(
              action.disabled && section.textContent.includes("Checking"),
              "Duplicate check available",
            );
            await set({ installed, status: "failed" });
            check(
              action.textContent.includes("Try again"),
              "Update retry missing",
            );
            await act(async () => action.click());
            await set({ installed, status: "current" });
            check(
              section.textContent.includes("up to date"),
              "Check result missing",
            );
            await set({ installed, status: "downloading", version });
            check(
              action.disabled && !settings.dataset.update,
              "Announced an incomplete update",
            );
            await set({ installed, status: "ready", version });
            check(
              settings.dataset.update === "true" &&
                action.textContent.includes("Restart"),
              "Restart missing",
            );
            check(
              !harness.appliedUpdates.length,
              "Restarted without user action",
            );
            await act(async () => action.click());
            check(
              harness.appliedUpdates.join() === version,
              "Wrong update requested",
            );
            for (const format of ["portable", "deb"] as const) {
              await set({ installed, status: "manual", version, format });
              check(
                action.textContent.includes("View downloads") &&
                  section.textContent.includes(format),
                "Wrong distribution guidance",
              );
              check(
                section.scrollWidth <= section.clientWidth,
                "Update text overflowed Settings",
              );
            }
            await act(async () =>
              mustQuery<HTMLButtonElement>(
                '[aria-label="Close Settings"]',
              ).click(),
            );
            check(
              document.activeElement === settings,
              "Closing updates lost focus",
            );
            await act(async () => settings.click());
            check(
              mustQuery(
                ".settings-pages > div",
              ).firstElementChild?.classList.contains("app-update"),
              "Opening Settings from the update badge hid the update below the menu",
            );
          } finally {
            await harness.dispose();
          }
        },
      ],
      [
        "offline status, reply recovery, and dismissible alerts",
        async () => {
          const harness = await createAppLayoutHarness();
          try {
            await harness.render("chat");
            await settle();
            inspect();
            const canvas = mustQuery<HTMLCanvasElement>(
              ".character-portrait canvas",
            );
            const retry: RetryReply = {
              messageId: crypto.randomUUID(),
              attemptId: crypto.randomUUID(),
            };
            await act(async () => {
              harness.presentation.set({ offline: true, motion: "reduced" });
              harness.conversation.set([
                firstMessage,
                {
                  ...secondMessage,
                  incomplete: true,
                  recovery: { kind: "retry", request: retry },
                },
              ]);
            });
            await settle();
            inspect();
            check(
              mustQuery(".network-status").textContent === "Offline" &&
                canvas.isConnected,
              "Offline replaced the portrait or lost the status",
            );
            check(
              document.querySelector(".incomplete-reply") &&
                document.querySelector(".reply-recovery button"),
              "Missing failed reply recovery",
            );
            await act(async () =>
              harness.presentation.set({ offline: false, motion: "full" }),
            );
            await act(async () => harness.notificationsBlocked.set(true));
            await settle();
            inspect();
            check(
              document
                .querySelector(".banner-error[role=alert]")
                ?.textContent?.includes("notification settings"),
              "A blocked notification was not reported",
            );
            const warning = mustQuery<HTMLElement>(".banner-error");
            check(
              warning.scrollHeight <= warning.clientHeight,
              "The notification warning is cut off",
            );
            await act(async () =>
              mustQuery<HTMLButtonElement>(".banner-error .dismiss").click(),
            );
            check(
              !document.querySelector(".banner-error"),
              "The notification warning could not be dismissed",
            );
            await act(async () =>
              harness.stoppedExtension.set("Habit companion"),
            );
            await settle();
            inspect();
            const stopped = document.querySelector<HTMLElement>(
              ".banner-error[role=alert]",
            );
            if (
              !stopped ||
              !stopped.textContent?.includes(
                "Habit companion keeps stopping",
              ) ||
              stopped.scrollHeight > stopped.clientHeight
            ) {
              throw new Error(
                "A stopped extension was not reported, or its message is cut off",
              );
            }
            await act(async () =>
              mustQuery<HTMLButtonElement>(".dismiss", stopped).click(),
            );
            check(
              !document.querySelector(".banner-error"),
              "The stopped extension message could not be dismissed",
            );
            check(
              !harness.requests.length &&
                !mustQuery(".network-status").textContent,
              "Reconnect submitted a message or left a stale badge",
            );
            await act(async () =>
              mustQuery<HTMLButtonElement>(".reply-recovery button").click(),
            );
            check(
              harness.requests.length === 1 &&
                harness.requests[0] === retry &&
                document.activeElement?.matches("textarea"),
              "Retry lost the original request or composer focus",
            );
            await act(async () =>
              harness.conversation.set([
                { ...firstMessage, recovery: { kind: "review" } },
              ]),
            );
            check(
              !document.querySelector(".reply-recovery button"),
              "Uncertain tool work offered a retry",
            );
          } finally {
            await harness.dispose();
          }
        },
      ],
      [
        "tool activity indicators and isolated grid change animation",
        async () => {
          const harness = await createAppLayoutHarness();
          try {
            await harness.render("chat");
            await settle();
            inspect();
            const canvas = mustQuery<HTMLCanvasElement>(
              ".character-portrait canvas",
            );
            const stageHeight = bounds(".character-stage").height;
            await act(async () =>
              harness.activity.set({
                label: "Searching the web",
                icon: "globe",
              }),
            );
            check(
              document.querySelector(".globe-land") &&
                mustQuery(".tool-activity").textContent ===
                  "Searching the web" &&
                bounds(".character-stage").height === stageHeight,
              "Search cue moved the portrait or lost its label",
            );
            const gameSlot = harness.slots.find(
              (slot) => slot.id === "game.main",
            );
            if (!gameSlot) throw new Error("Missing game slot");
            await act(async () => {
              harness.selection.set(gameSlot.id);
              harness.activity.set({ label: "Making a move", icon: "game" });
            });
            await settle();
            check(
              bounds(".activity-icon").right <
                bounds(".slot-panel-heading").left && canvas.isConnected,
              "Activity overlapped the card heading or remounted the portrait",
            );
            const game = gameSlot.state;
            const state = game.getState();
            if (state.panel.type !== "grid")
              throw new Error("Expected grid panel for game slot");
            const gridPanel = state.panel;
            const cell = mustQuery<HTMLElement>(".slot-panel-grid-cell span");
            await act(async () =>
              game.replaceState({
                ...state,
                panel: { ...gridPanel, change: { revision: 1, ids: ["0"] } },
              }),
            );
            if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
              const secondCell = document.querySelectorAll(
                ".slot-panel-grid-cell span",
              )[1];
              if (!secondCell) throw new Error("Missing second grid cell");
              check(
                cell.getAnimations().length === 1 &&
                  !secondCell.getAnimations().length,
                "Grid edit did not isolate the changed cell",
              );
            }
            await act(async () => {
              harness.activity.set(null);
              harness.selection.set(null);
            });
            check(
              !document.querySelector(".activity-icon"),
              "Completed activity remained visible",
            );
            await act(async () => harness.conversation.set([]));
            check(
              bounds(".character-stage").height === stageHeight,
              "Empty chat resized the portrait",
            );
          } finally {
            await harness.dispose();
          }
        },
      ],
      [
        "busy turn shortcuts, character switch, dock folder, and settings shortcut",
        async () => {
          const harness = await createAppLayoutHarness();
          const replyGate = createDeferred();
          try {
            await harness.render("chat");
            await settle();
            inspect();
            const canvas = mustQuery<HTMLCanvasElement>(
              ".character-portrait canvas",
            );
            const initialStarts = harness.starts;
            harness.setPendingSend(replyGate.promise);
            let replyTurn!: Promise<unknown>;
            await act(async () => {
              harness.conversation.set(messages.slice(0, 1));
              replyTurn = harness.services.chat.sendMessage({
                messageId: crypto.randomUUID(),
                attemptId: crypto.randomUUID(),
              });
            });
            const shortcut = document.querySelector<HTMLButtonElement>(
              ".suggestion-chips button",
            );
            if (!shortcut?.disabled)
              throw new Error("Busy state removed or enabled the shortcuts");
            const viewportHeight = bounds(".conversation-scroller").height;
            await act(async () => {
              harness.setPendingSend(null);
              replyGate.resolve();
              await replyTurn;
              harness.conversation.set(messages);
            });
            check(
              shortcut.isConnected &&
                !shortcut.disabled &&
                bounds(".conversation-scroller").height === viewportHeight,
              "Finishing a reply moved the conversation",
            );
            await act(async () => {
              await harness.services.chat.changeVariant("robot");
            });
            check(
              harness.starts === initialStarts &&
                canvas.isConnected &&
                canvas.ariaLabel === "Pixel",
              "Character change restarted the chat session or lost the portrait",
            );
            await act(async () => {
              await harness.services.chat.changeVariant("human");
            });
            const folder = document.querySelector<HTMLElement>(
              ".extension-slot-folder",
            );
            if (!folder)
              throw new Error("Cards folder missing from the compact dock");
            check(
              folder.getAttribute("aria-expanded") === "false",
              "Cards folder started expanded",
            );
            check(
              getComputedStyle(mustQuery(".extension-slot-tray")).visibility ===
                "hidden",
              "Dock icons were visible while the folder was closed",
            );
            await act(async () =>
              window.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: ",",
                  code: "Comma",
                  ctrlKey: true,
                  bubbles: true,
                  cancelable: true,
                }),
              ),
            );
            check(
              document
                .querySelector("dialog[open]")
                ?.getAttribute("aria-label") === "Settings",
              "Ctrl+, did not open settings",
            );
            await act(async () =>
              mustQuery<HTMLButtonElement>(
                '[aria-label="Close Settings"]',
              ).click(),
            );
            check(
              !document.querySelector("dialog[open]"),
              "Settings stayed open after close",
            );
          } finally {
            harness.setPendingSend(null);
            replyGate.resolve();
            await harness.dispose();
          }
        },
      ],
      [
        "all eleven extension cards, garden interactions, and habit entry",
        async () => {
          const harness = await createAppLayoutHarness();
          try {
            await harness.render("chat");
            await settle();
            inspect();
            const canvas = mustQuery<HTMLCanvasElement>(
              ".character-portrait canvas",
            );
            for (const slot of harness.slots) {
              await act(async () => harness.selection.set(slot.id));
              await settle();
              inspect();
              if (slot.id === "tasks.main") {
                const boxes = document.querySelectorAll<HTMLElement>(
                  ".slot-panel-checkbox",
                );
                check(boxes.length === 12, "Missing task checkboxes");
                for (const box of boxes) {
                  const label = box.nextElementSibling?.firstElementChild;
                  if (!(label instanceof HTMLElement))
                    throw new Error("Missing task checkbox label");
                  const line = parseFloat(getComputedStyle(label).lineHeight);
                  const firstLine =
                    label.getBoundingClientRect().top + line / 2;
                  const rect = box.getBoundingClientRect();
                  check(
                    Math.abs(rect.top + rect.height / 2 - firstLine) <= 1,
                    "Checkbox misaligned with the first line of " +
                      label.textContent,
                  );
                }
              }
              if (slot.id === "garden.main") {
                const surface = mustQuery<HTMLElement>(".scene-surface");
                const resize =
                  mustQuery<HTMLButtonElement>(".slot-panel-resize");
                const guide = mustQuery<HTMLButtonElement>(
                  ".scene-help",
                  surface,
                );
                const height = surface.clientHeight;
                check(
                  surface.scrollHeight === height &&
                    surface.scrollWidth === surface.clientWidth,
                  "Garden needs scrolling",
                );
                check(
                  !surface.querySelector("progress") &&
                    mustQuery(".scene-counter", surface).textContent ===
                      "2 flowers",
                  "Incorrect flower count",
                );
                await act(async () =>
                  mustQuery<HTMLButtonElement>(
                    'button[aria-label^="Rose,"]',
                    surface,
                  ).click(),
                );
                check(
                  mustQuery(
                    ".scene-description",
                    surface,
                  ).textContent?.includes("In full bloom"),
                  "Cannot inspect flower",
                );
                await act(async () => resize.click());
                inspect();
                check(
                  surface.isConnected &&
                    surface.clientHeight > height &&
                    canvas.isConnected,
                  "Enlarge remounted or did not enlarge the garden",
                );
                await act(async () => guide.click());
                const tips = mustQuery<HTMLElement>(".scene-guide", surface);
                check(
                  tips.scrollHeight <= tips.clientHeight + 1 && !tips.hidden,
                  "Cannot read the guide",
                );
                const escape = async () =>
                  act(async () =>
                    guide.dispatchEvent(
                      new KeyboardEvent("keydown", {
                        key: "Escape",
                        bubbles: true,
                        cancelable: true,
                      }),
                    ),
                  );
                await escape();
                check(
                  tips.hidden &&
                    document.activeElement === guide &&
                    surface.clientHeight > height,
                  "Escape closed the wrong layer",
                );
                await escape();
                check(
                  document.activeElement === resize &&
                    surface.clientHeight === height,
                  "Restore size lost focus or changed height",
                );
                await act(async () =>
                  mustQuery<HTMLButtonElement>(
                    'button[aria-label^="Cosmos,"]',
                    surface,
                  ).click(),
                );
                const plant = mustQuery<HTMLButtonElement>(
                  ".scene-action",
                  surface,
                );
                check(
                  plant.textContent === "Grow next",
                  "Missing planting choice",
                );
                plant.focus();
                await act(async () => plant.click());
                check(
                  document.activeElement === plant &&
                    plant.textContent === "Back",
                  "Plant choice lost keyboard focus",
                );
                check(
                  mustQuery(
                    ".scene-description",
                    surface,
                  ).textContent?.includes("Next after Violet"),
                  "Choice not saved",
                );
                await act(async () =>
                  mustQuery<HTMLButtonElement>(
                    ".scene-action",
                    surface,
                  ).click(),
                );
                const water = mustQuery<HTMLButtonElement>(
                  ".scene-action",
                  surface,
                );
                await act(async () => water.click());
                check(
                  mustQuery(".scene-counter", surface).textContent ===
                    "3 flowers" &&
                    water.textContent === "Watered" &&
                    water.getAttribute("aria-disabled") === "true",
                  "Watering did not advance a flower",
                );
                if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
                  check(
                    mustQuery(
                      '[data-change-id="Violet"]',
                      surface,
                    ).getAnimations().length === 1 &&
                      mustQuery(
                        '[data-change-id="Rose"]',
                        surface,
                      ).getAnimations().length === 0,
                    "Growth animation targeted the wrong plant",
                  );
                }
                check(
                  mustQuery(
                    ".scene-description",
                    surface,
                  ).textContent?.includes("Cosmos"),
                  "Did not advance to next plant",
                );
              }
              if (slot.id === "habits.main") {
                const input = mustQuery<HTMLInputElement>(".slot-entry input");
                const submit = async (name: string) => {
                  input.focus();
                  await setFieldValue(input, name);
                  const form = input.form;
                  if (!form) throw new Error("Missing habit entry form");
                  await act(async () => form.requestSubmit());
                };
                await submit("Walk");
                check(
                  input.value === "Walk" &&
                    document.querySelector(".slot-panel-body [role=alert]")
                      ?.textContent === "Already added",
                  "Lost failed entry",
                );
                const size = mustQuery<HTMLButtonElement>(".slot-panel-resize");
                await act(async () => size.click());
                check(
                  input.isConnected && input.value === "Walk",
                  "Resizing lost the entry",
                );
                inspect();
                await submit("Cycle");
                check(
                  harness.committedHabit === "Cycle" &&
                    !input.value &&
                    document.activeElement === input,
                  "Entry retry or focus failed",
                );
              }
              const body =
                document.querySelector<HTMLElement>(".slot-panel-body");
              if (body)
                check(
                  body.scrollWidth <= body.clientWidth + 1,
                  "Horizontal overflow in " + slot.label,
                );
            }
          } finally {
            await harness.dispose();
          }
        },
      ],
      [
        "long cancel error cap, dock keyboard reachability, markdown selection, and scroll ownership",
        async () => {
          const harness = await createAppLayoutHarness();
          const busyGate = createDeferred();
          try {
            await harness.render("chat");
            await settle();
            await act(async () => harness.selection.set("working-list.main"));
            await settle();
            inspect();
            harness.setPendingSend(busyGate.promise);
            let busyTurn!: Promise<unknown>;
            await act(async () => {
              busyTurn = harness.services.chat.sendMessage({
                messageId: crypto.randomUUID(),
                attemptId: crypto.randomUUID(),
              });
            });
            await settle();
            inspect();
            harness.setCancelError(
              "The connection could not be completed. ".repeat(12),
            );
            await act(async () => {
              await harness.services.chat.stopStreaming();
            });
            harness.setCancelError(null);
            await settle();
            inspect();
            check(
              mustQuery<HTMLElement>(".banner-error").clientHeight <= 96,
              "Long error consumes chat space",
            );
            await act(async () => harness.services.chat.clearError());
            const dock = mustQuery<HTMLElement>(".extension-dock");
            const folderControl = document.querySelector<HTMLButtonElement>(
              ".extension-slot-folder",
            );
            const visibleDockButtons = [
              folderControl,
              ...dock.querySelectorAll<HTMLButtonElement>("button"),
            ].filter((button, index, buttons): button is HTMLButtonElement => {
              if (!button || buttons.indexOf(button) !== index) return false;
              const style = getComputedStyle(button);
              const rect = button.getBoundingClientRect();
              return (
                style.visibility !== "hidden" &&
                style.pointerEvents !== "none" &&
                rect.width > 0 &&
                rect.height > 0
              );
            });
            check(
              visibleDockButtons.length >= 1,
              "Dock has no visible control",
            );
            dock.scrollLeft = dock.scrollWidth;
            const firstDockButton = visibleDockButtons[0];
            const lastDockButton = visibleDockButtons.at(-1);
            if (!firstDockButton || !lastDockButton)
              throw new Error("Missing visible dock buttons");
            for (const control of [firstDockButton, lastDockButton]) {
              control.focus();
              const rect = control.getBoundingClientRect();
              check(
                rect.left >= dock.getBoundingClientRect().left &&
                  rect.right <= dock.getBoundingClientRect().right + 1,
                "Toolbar control unreachable by keyboard",
              );
            }
            await act(async () => {
              harness.selection.set(null);
              harness.setPendingSend(null);
              busyGate.resolve();
              await busyTurn;
              harness.conversation.set([
                ...messages,
                {
                  id: "app-layout-3",
                  role: "assistant",
                  content:
                    "## A summary\n\n" +
                    "Readable text. ".repeat(100) +
                    "\n\n```typescript\nconst longLine = '" +
                    "long".repeat(80) +
                    "';\n```\n\n| Task | Status |\n|---|---|\n|Review|Ready|",
                  sources: [
                    {
                      title: "A useful source with a long descriptive title",
                      url: "https://example.com/reference",
                    },
                  ],
                },
              ]);
            });
            await settle();
            inspect();
            check(
              getComputedStyle(mustQuery(".message-markdown")).userSelect ===
                "text",
              "Messages cannot be selected for copying",
            );
            const scroller = mustQuery<HTMLElement>(".conversation-scroller");
            await act(async () => {
              scroller.scrollTop = scroller.scrollHeight;
              scroller.dispatchEvent(new Event("scroll"));
            });

            const firstSlotId = harness.ids[0];
            if (!firstSlotId) throw new Error("Missing first slot id");
            await act(async () => harness.selection.set(firstSlotId));
            await settle();
            check(
              scroller.scrollHeight -
                scroller.scrollTop -
                scroller.clientHeight <
                2,
              "Opening card loses latest reply",
            );
            mustElement("root").style.width = "340px";
            await settle();
            check(
              scroller.scrollHeight -
                scroller.scrollTop -
                scroller.clientHeight <
                2,
              "Narrower layout loses the latest reply",
            );
            mustElement("root").style.width = "100%";
            await settle();
            await act(async () => {
              scroller.scrollTop = 0;
              scroller.dispatchEvent(new Event("scroll"));
            });
            await act(async () => harness.selection.set(null));
            await settle();
            check(
              scroller.scrollTop === 0,
              "Resizing steals position while reading history",
            );
          } finally {
            harness.setPendingSend(null);
            busyGate.resolve();
            await harness.dispose();
          }
        },
      ],
      [
        "provider switch preserves in-progress draft",
        async () => {
          const harness = await createAppLayoutHarness();
          try {
            // Changing the provider in the middle of a message must not lose it.
            await harness.renderApp();
            await settle();
            const press = async (label: string) => {
              const target = [
                ...document.querySelectorAll<HTMLButtonElement>("button"),
              ].find(
                (button) =>
                  button.checkVisibility() &&
                  ((button.textContent?.trim() ?? "") === label ||
                    button.ariaLabel === label),
              );
              if (!target) throw new Error(`Missing button ${label}`);
              await act(async () => target.click());
            };
            const typed = mustQuery<HTMLTextAreaElement>(".chat-textarea");
            await setFieldValue(typed, "Half a thought");
            await press("Open settings");
            await act(async () =>
              mustQuery<HTMLButtonElement>(
                '[data-settings-page="provider"]',
              ).click(),
            );
            await press("Change provider or key");
            await settle();
            check(
              document.body.textContent?.includes("AI provider") &&
                !mustQuery(".chat-textarea").checkVisibility(),
              "The provider screen did not replace the chat",
            );
            await press("Back to chat");
            await settle();
            const restored = mustQuery<HTMLTextAreaElement>(".chat-textarea");
            check(
              restored.checkVisibility() &&
                restored.value === "Half a thought" &&
                document.activeElement === restored &&
                !document.querySelector("dialog[open]"),
              "Changing the provider lost the message being written",
            );
          } finally {
            await harness.dispose();
          }
        },
      ],
    ]);
    mustElement("result").textContent =
      "PASS: full compact chat, eleven resizable cards, garden planting and watering, busy toolbar, markdown, copy selection, scroll ownership, composer reachability and drafts kept during provider setup";
  }
} catch (error) {
  mustElement("result").textContent =
    `FAIL: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
}
