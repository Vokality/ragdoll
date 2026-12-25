import {
  createExtension as defineExtension,
  localDay,
  watchLocalTime,
  openLocalState,
  validatedTool,
  reminderSchema,
  scheduleReminder,
  z,
  type ConfigSchema,
  type ExtensionHostEnvironment,
  type ExtensionRuntimeContribution,
  type RagdollExtension,
  type ToolPropertySchema,
} from "@vokality/ragdoll-extensions";
import {
  createSlotState,
  type SlotState,
  type ListPanelItem,
  type PanelAction,
} from "@vokality/ragdoll-extensions/slots";

const id = "habits";
export function createExtension(): RagdollExtension {
  return defineExtension({
    id,
    name: "Habit companion",
    version: "0.4.1",
    description:
      "Build routines with check-ins, streaks and optional reminders",
    requiredCapabilities: ["storage", "logger", "timers"],
    optionalCapabilities: ["dailyActivity", "lifecycle", "notifications"],
    createRuntime,
  });
}

const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export type Weekday = (typeof WEEKDAYS)[number];
const weekday = z.enum(WEEKDAYS);
const frequency = z.enum(["daily", "weekdays", "weekends"]);
export type HabitSchedule = "daily" | "weekdays" | "weekends" | Weekday[];

const DAY_BY_INDEX: readonly Weekday[] = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const DAY_LABELS: Record<Weekday, { short: string; full: string }> = {
  monday: { short: "Mon", full: "Monday" },
  tuesday: { short: "Tue", full: "Tuesday" },
  wednesday: { short: "Wed", full: "Wednesday" },
  thursday: { short: "Thu", full: "Thursday" },
  friday: { short: "Fri", full: "Friday" },
  saturday: { short: "Sat", full: "Saturday" },
  sunday: { short: "Sun", full: "Sunday" },
};
const PRESET_DAYS: Record<z.infer<typeof frequency>, readonly Weekday[]> = {
  daily: WEEKDAYS,
  weekdays: ["monday", "tuesday", "wednesday", "thursday", "friday"],
  weekends: ["saturday", "sunday"],
};

function normalizeSchedule(schedule: HabitSchedule): HabitSchedule {
  if (!Array.isArray(schedule)) return schedule;
  const chosen = new Set(schedule);
  const ordered = WEEKDAYS.filter((day) => chosen.has(day));
  if (ordered.length === 7) return "daily";
  if (ordered.length === 5 && !chosen.has("saturday") && !chosen.has("sunday"))
    return "weekdays";
  if (ordered.length === 2 && chosen.has("saturday") && chosen.has("sunday"))
    return "weekends";
  return ordered;
}

function scheduleDays(schedule: HabitSchedule): readonly Weekday[] {
  return Array.isArray(schedule) ? schedule : PRESET_DAYS[schedule];
}

function formatSchedule(schedule: HabitSchedule): string {
  return Array.isArray(schedule)
    ? schedule.map((day) => DAY_LABELS[day].short).join(", ")
    : schedule;
}

function scheduleKey(schedule: HabitSchedule): string {
  return Array.isArray(schedule) ? schedule.join(",") : schedule;
}

const habitScheduleSchema: z.ZodType<HabitSchedule> = z
  .union([frequency, z.array(weekday).min(1).max(7)])
  .transform(normalizeSchedule);
const scheduleProperty: ToolPropertySchema = {
  anyOf: [
    { type: "string", enum: frequency.options },
    {
      type: "array",
      items: { type: "string", enum: WEEKDAYS },
      minItems: 1,
      maxItems: 7,
    },
  ],
  description:
    'Either "daily", "weekdays", "weekends", or specific days such as ["monday", "wednesday", "friday"].',
};
const title = z.string().trim().min(1).max(72);
export interface Habit {
  id: string;
  name: string;
  schedule: HabitSchedule;
  started: string;
  days: string[];
}
const habitSchema: z.ZodType<Habit> = z.strictObject({
  id: z.uuid(),
  name: title,
  schedule: habitScheduleSchema,
  started: z.iso.date(),
  days: z.array(z.iso.date()),
});
export interface HabitProgress {
  id: string;
  name: string;
  schedule: HabitSchedule;
  due: boolean;
  checked: boolean;
  streak: number;
  week: number;
}
const stateSchema = z.strictObject({
  habits: z.array(habitSchema).max(100),
  reminder: reminderSchema,
});
function due(habit: Pick<Habit, "schedule">, date: Date): boolean {
  const day = DAY_BY_INDEX[date.getDay()];
  return day !== undefined && scheduleDays(habit.schedule).includes(day);
}
export function progress(habit: Habit, date: Date = new Date()): HabitProgress {
  const today = localDay(date);
  const cursor = new Date(date);
  const completed = new Set(habit.days);
  let streak = 0,
    week = 0;
  let ongoing = true;
  for (let i = 0; ongoing || i < 7; i++) {
    const key = localDay(cursor);
    if (key < habit.started) break;
    if (due(habit, cursor)) {
      if (completed.has(key)) {
        if (ongoing) streak++;
        if (i < 7) week++;
      } else if (i > 0) ongoing = false;
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return {
    id: habit.id,
    name: habit.name,
    schedule: habit.schedule,
    due: due(habit, date),
    checked: completed.has(today),
    streak,
    week,
  };
}
async function createRuntime(
  host: ExtensionHostEnvironment,
): Promise<ExtensionRuntimeContribution> {
  const store = await openLocalState(host, id, stateSchema, {
    habits: [],
    reminder: { enabled: false },
  });
  /** The habit that is open on the card, and which sub-view is shown. */
  let open: { id: string; mode: "schedule" | "days" | "removing" } | undefined;
  function show(next: typeof open) {
    open = next;
    render();
  }
  function report() {
    const habits = store.get().habits.map((h) => progress(h));
    const today = habits.filter((h) => h.due);
    const remaining = today.filter((h) => !h.checked);
    const label = today.length
      ? today.length - remaining.length + " of " + today.length + " today"
      : "No habits due today";
    return { habits, label, remaining };
  }
  function requireNewName(habits: Habit[], name: string) {
    if (habits.some((h) => h.name.toLowerCase() === name.toLowerCase()))
      throw new Error("You already have this habit.");
  }
  async function add(name: string, schedule: Habit["schedule"]) {
    const habit: Habit = {
      id: crypto.randomUUID(),
      name: title.parse(name),
      schedule: normalizeSchedule(schedule),
      days: [],
      started: localDay(),
    };
    await store.update((old) => {
      requireNewName(old.habits, habit.name);
      if (old.habits.length >= 100)
        throw new Error("Remove a habit to make room for a new one.");
      return { ...old, habits: [...old.habits, habit] };
    });
    return progress(habit);
  }
  async function change(
    key: string,
    edit: (h: Habit, habits: Habit[]) => Habit | null,
  ) {
    return store.update((old) => {
      if (!old.habits.some((h) => h.id === key))
        throw new Error("Habit no longer available.");
      return {
        ...old,
        habits: old.habits.flatMap((h) =>
          h.id === key ? (edit(h, old.habits) ?? []) : h,
        ),
      };
    });
  }
  async function edit(
    key: string,
    { name, schedule }: Partial<Pick<Habit, "name" | "schedule">>,
  ) {
    await change(key, (h, habits) => {
      if (name)
        requireNewName(
          habits.filter((other) => other !== h),
          name,
        );
      return {
        ...h,
        name: name ?? h.name,
        schedule: schedule ? normalizeSchedule(schedule) : h.schedule,
      };
    });
    return report();
  }
  async function check(key: string, done: boolean) {
    const day = localDay();
    let earned = false;
    await change(key, (h) => {
      if (!due(h, new Date()))
        throw new Error("This habit isn’t scheduled today.");
      if (h.days.includes(day) === done) return h;
      earned = done;
      return {
        ...h,
        days: done ? [...h.days, day] : h.days.filter((d) => d !== day),
      };
    });
    if (earned)
      await host.dailyActivity?.celebrate?.({
        kind: "habit",
        id: key + ":" + day,
      });
  }
  function card(): SlotState {
    const { habits, label, remaining } = report();
    const complete = habits.some((h) => h.due) && !remaining.length;
    const detail = habits.find((h) => h.id === open?.id);
    if (detail && open?.mode === "removing") {
      return {
        visible: true,
        badge: null,
        panel: {
          type: "list",
          title: "Remove habit?",
          items: [
            {
              id: "confirm",
              label: detail.name,
              sublabel: "This will delete the habit and its check-in history.",
            },
          ],
          actions: [
            {
              id: "cancel",
              label: "Keep habit",
              onClick: () => show({ id: detail.id, mode: "schedule" }),
            },
            {
              id: "delete-" + detail.id,
              label: "Delete",
              variant: "danger",
              onClick: async () => {
                await change(detail.id, () => null);
                show(undefined);
              },
            },
          ],
        },
      };
    }
    if (detail && open?.mode === "days") {
      const active = new Set(scheduleDays(detail.schedule));
      const fields: ConfigSchema = Object.fromEntries(
        WEEKDAYS.map((day) => [
          day,
          {
            type: "boolean" as const,
            label: DAY_LABELS[day].full,
            default: active.has(day),
          },
        ]),
      );
      return {
        badge: null,
        visible: true,
        panel: {
          type: "form",
          title: "Habit days",
          status: { label: detail.name },
          formId: "days:" + detail.id + ":" + scheduleKey(detail.schedule),
          fields,
          submitLabel: "Save",
          onSubmit: async (values) => {
            const selected = WEEKDAYS.filter((day) => values[day] === true);
            if (!selected.length) throw new Error("Choose at least one day.");
            const schedule = normalizeSchedule(selected);
            await change(detail.id, (h) => ({ ...h, schedule }));
            show(undefined);
          },
          actions: [
            {
              id: "back",
              label: "Back",
              onClick: () => show({ id: detail.id, mode: "schedule" }),
            },
          ],
        },
      };
    }
    if (detail) {
      const custom = Array.isArray(detail.schedule);
      const presetItems: ListPanelItem[] = frequency.options.map(
        (schedule) => ({
          id: detail.id + "-" + schedule,
          label: schedule.charAt(0).toUpperCase() + schedule.slice(1),
          status: detail.schedule === schedule ? "success" : "default",
          actionLabel:
            detail.schedule === schedule ? "Selected" : "Set schedule",
          onClick: async () => {
            await change(detail.id, (h) => ({ ...h, schedule }));
          },
        }),
      );
      const items: ListPanelItem[] = custom
        ? [
            {
              id: detail.id + "-custom",
              label: "Specific days",
              sublabel: formatSchedule(detail.schedule),
              status: "success",
              actionLabel: "Edit days",
              onClick: () => show({ id: detail.id, mode: "days" }),
            },
            ...presetItems,
          ]
        : presetItems;
      const scheduleActions: PanelAction[] = [
        {
          id: "back",
          label: "Done",
          variant: "primary",
          onClick: () => show(undefined),
        },
        ...(custom
          ? []
          : [
              {
                id: "days-" + detail.id,
                label: "Pick days",
                onClick: () => show({ id: detail.id, mode: "days" }),
              },
            ]),
        {
          id: "remove-" + detail.id,
          label: "Remove",
          variant: "danger",
          onClick: () => show({ id: detail.id, mode: "removing" }),
        },
      ];
      return {
        badge: null,
        visible: true,
        panel: {
          type: "list",
          title: "Habit schedule",
          status: { label: detail.name },
          items,
          actions: scheduleActions,
        },
      };
    }
    const actions: PanelAction[] = [];
    if (host.notifications && habits.length)
      actions.push({
        id: "reminder",
        label: store.get().reminder.enabled
          ? "Turn off 9 am reminder"
          : "Remind me at 9 am",
        onClick: async () => {
          await store.update((old) => ({
            ...old,
            reminder: { ...old.reminder, enabled: !old.reminder.enabled },
          }));
        },
      });
    return {
      visible: true,
      badge: null,
      panel: {
        type: "list",
        title: "Habit companion",
        status: {
          label: habits.length ? label : "Start small",
          tone: complete ? "success" : remaining.length ? "active" : "default",
        },
        entry: {
          id: "new-habit",
          label: "Add",
          placeholder: "New daily habit",
          maxLength: 72,
        },
        onSubmit: async (name) => {
          await add(name, "daily");
        },
        emptyMessage:
          "Try “Stretch for 5 minutes”. Select a habit to change its schedule.",
        draft: {
          label: "Habit ideas",
          prompt: "Help me choose one small habit that fits my day.",
        },
        items: habits.map((h) => ({
          id: h.id,
          label: h.name,
          checkable: h.due,
          checked: h.checked && h.due,
          sublabel: [
            formatSchedule(h.schedule),
            h.due
              ? h.streak
                ? h.streak + " in a row"
                : "Ready today"
              : "Rest day",
            h.week + " in 7 days",
          ].join(" · "),
          actionLabel: "Schedule",
          onClick: () => show({ id: h.id, mode: "schedule" }),
          onToggle: h.due ? () => check(h.id, !h.checked) : undefined,
        })),
        actions,
      },
    };
  }
  const slot = createSlotState(card(), (error) =>
    host.logger?.error(String(error)),
  );
  function publishSummary() {
    const { habits, label, remaining } = report();
    host.dailyActivity?.publish?.(
      habits.length
        ? {
            title: "Habits",
            detail:
              label +
              (remaining.length ? " · Next up, " + remaining[0]?.name : ""),
          }
        : null,
    );
  }
  function render() {
    slot.replaceState(card());
    publishSummary();
  }
  publishSummary();
  store.subscribe(render);
  const midnight = watchLocalTime(host, 0, render);
  const stop = scheduleReminder(
    host,
    9,
    async (day) => {
      let body: string | undefined;
      await store.update((old) => {
        if (
          !old.reminder.enabled ||
          old.reminder.lastDay === day ||
          !report().remaining.length
        )
          return old;
        body = "A little time for your habits? " + report().label + ".";
        return { ...old, reminder: { enabled: true, lastDay: day } };
      });
      return body;
    },
    "Habit companion",
  );
  return {
    slots: [
      {
        id: id + ".main",
        label: "Habits",
        state: slot,
        priority: 54,
        icon: "habit",
      },
    ],
    tools: [
      validatedTool(
        "list_habits",
        "Read habits with schedules and recent progress.",
        { type: "object", properties: {}, additionalProperties: false },
        z.strictObject({}),
        report,
        { effect: "read" },
      ),
      validatedTool(
        "add_habit",
        "Add a habit when requested. Use daily unless specified. Supports daily, weekdays, weekends, or specific days of the week.",
        {
          type: "object",
          properties: {
            name: { type: "string", maxLength: 72 },
            schedule: scheduleProperty,
          },
          required: ["name", "schedule"],
          additionalProperties: false,
        },
        z.strictObject({ name: title, schedule: habitScheduleSchema }),
        (args) => add(args.name, args.schedule),
      ),
      validatedTool(
        "check_habit",
        "Mark a scheduled habit done or undo today's check-in by id.",
        {
          type: "object",
          properties: { id: { type: "string" }, done: { type: "boolean" } },
          required: ["id", "done"],
          additionalProperties: false,
        },
        z.strictObject({ id: z.uuid(), done: z.boolean() }),
        async (args) => {
          await check(args.id, args.done);
          return report();
        },
      ),
      validatedTool(
        "update_habit",
        "Rename a habit or change its schedule (daily, weekdays, weekends, or specific days) by id. Its check-ins are kept.",
        {
          type: "object",
          properties: {
            id: { type: "string" },
            name: { type: "string", maxLength: 72 },
            schedule: scheduleProperty,
          },
          required: ["id"],
          additionalProperties: false,
        },
        z.strictObject({
          id: z.uuid(),
          name: title.optional(),
          schedule: habitScheduleSchema.optional(),
        }),
        ({ id: key, ...changes }) => edit(key, changes),
      ),
      validatedTool(
        "remove_habit",
        "Remove a habit and its check-in history by id.",
        {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
          additionalProperties: false,
        },
        z.strictObject({ id: z.uuid() }),
        async (args) => {
          await change(args.id, () => null);
          return report();
        },
        {
          effect: "destructive",
          confirmation: (args) => {
            const habit = store.get().habits.find((h) => h.id === args.id);
            return habit
              ? `Remove the habit “${habit.name}” and its check-in history?`
              : "Remove this habit?";
          },
        },
      ),
    ],
    dispose() {
      midnight();
      stop();
      return store.close();
    },
  };
}
