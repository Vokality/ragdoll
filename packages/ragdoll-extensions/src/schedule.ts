import { z } from "zod";
import { localDay } from "./daily-activity.js";
import type { ExtensionHostEnvironment } from "./types/host-environment.js";

export const localDateSchema: z.ZodISODate = z.iso.date("Choose a date");
/** Hours and minutes on a 24-hour clock, such as 15:00. */
export const localTimeSchema: z.ZodISOTime = z.iso.time({
  precision: -1,
  error: "Choose a time",
});
export type Repeat = "daily" | "weekdays" | "weekly";
export const repeatSchema: z.ZodEnum<{
  readonly daily: "daily";
  readonly weekdays: "weekdays";
  readonly weekly: "weekly";
}> = z.enum(["daily", "weekdays", "weekly"]);

export interface Schedule {
  readonly date: string;
  readonly time: string;
  readonly repeat?: Repeat;
}

/**
 * One occurrence in the device's own time, and how it repeats. Local values keep
 * 3 pm at 3 pm after a time zone or daylight saving change. Weekly schedules
 * repeat on the weekday of `date`.
 */
export const scheduleSchema: z.ZodType<Schedule> = z.strictObject({
  date: localDateSchema,
  time: localTimeSchema,
  repeat: repeatSchema.optional(),
});

/** The instant this occurrence is due. A time skipped by daylight saving moves later. */
export function scheduledAt({ date, time }: Schedule): number {
  return new Date(`${date}T${time}`).getTime();
}

export function formatDate(date: string): string {
  return new Date(`${date}T12:00`).toLocaleDateString(undefined, {
    dateStyle: "medium",
  });
}

export function formatTime(time: string): string {
  return new Date(`2000-01-01T${time}`).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function addDays(date: string, days: number): string {
  const day = new Date(`${date}T12:00`);
  day.setDate(day.getDate() + days);
  return localDay(day);
}

function repeatsOn(schedule: Schedule, date: string): boolean {
  const weekday = new Date(`${date}T12:00`).getDay();
  switch (schedule.repeat) {
    case "daily":
      return true;
    case "weekdays":
      return weekday !== 0 && weekday !== 6;
    case "weekly":
      return weekday === new Date(`${schedule.date}T12:00`).getDay();
    case undefined:
      return date === schedule.date;
  }
}

/** The first occurrence later than `after`, which may be the schedule itself. */
export function occurrenceAfter(
  schedule: Schedule,
  after: number,
): Schedule | undefined {
  const baseAt = scheduledAt(schedule);
  if (!Number.isFinite(after) || !Number.isFinite(baseAt)) return undefined;
  if (!schedule.repeat) return baseAt > after ? schedule : undefined;
  const earliest = localDay(new Date(after));
  let date = schedule.date > earliest ? schedule.date : earliest;
  for (let steps = 0; steps < 366; steps++) {
    const occurrence = { ...schedule, date };
    if (repeatsOn(schedule, date) && scheduledAt(occurrence) > after)
      return occurrence;
    date = addDays(date, 1);
  }
  return undefined;
}

/** The most recent occurrence that has come due, skipping any older ones. */
export function latestOccurrence(
  schedule: Schedule,
  now: number,
): Schedule | undefined {
  const baseAt = scheduledAt(schedule);
  if (!Number.isFinite(now) || !Number.isFinite(baseAt)) return undefined;
  if (baseAt > now) return undefined;
  if (!schedule.repeat) return schedule;
  for (
    let date = localDay(new Date(now)), steps = 0;
    date > schedule.date && steps < 366;
    date = addDays(date, -1), steps++
  ) {
    const occurrence = { ...schedule, date };
    if (repeatsOn(schedule, date) && scheduledAt(occurrence) <= now)
      return occurrence;
  }
  return schedule;
}

const ON_TIME_MS = 5 * 60_000;

/** Whether the host was closed, asleep or busy when this occurrence came due. */
export function isLate(schedule: Schedule, now: number): boolean {
  return now - scheduledAt(schedule) > ON_TIME_MS;
}

/** Reads naturally after a word such as “Due”: “tomorrow at 9:00 AM”. */
export function describeOccurrence(schedule: Schedule, now: number): string {
  const at = new Date(scheduledAt(schedule));
  const today = localDay(new Date(now));
  const time = formatTime(schedule.time);
  const nearby = new Map([
    [addDays(today, -1), "yesterday"],
    [today, "today"],
    [addDays(today, 1), "tomorrow"],
  ]).get(schedule.date);
  if (nearby) return `${nearby} at ${time}`;
  const soon = schedule.date > today && schedule.date < addDays(today, 7);
  const day = at.toLocaleDateString(
    undefined,
    soon
      ? { weekday: "long" }
      : {
          weekday: "short",
          month: "short",
          day: "numeric",
          ...(schedule.date.slice(0, 4) === today.slice(0, 4)
            ? {}
            : { year: "numeric" }),
        },
  );
  return `${day} at ${time}`;
}

/** Long waits are split up, so a changed clock or time zone is noticed. */
const LONGEST_WAIT_MS = 15 * 60_000;
const SHORTEST_WAIT_MS = 1_000;
const RETRY_MS = 60_000;

export interface DeadlineWatch {
  /** Call when the next deadline may have changed. */
  refresh(): void;
  stop(): void;
}

/**
 * Call `claim` once a deadline passes, including one that passed while the host
 * was closed or asleep. `claim` records what came due and moves `next` on. When
 * it rejects, it is tried again a minute later.
 */
export function watchDeadline(
  host: Pick<ExtensionHostEnvironment, "timers" | "lifecycle" | "logger">,
  { next, claim }: { next(): number | undefined; claim(): Promise<void> },
): DeadlineWatch {
  const timers = host.timers;
  if (!timers) throw new Error("Host timers required");
  let cancel: (() => void) | undefined;
  let claiming = false;
  let stopped = false;

  function wait(least: number) {
    cancel?.();
    cancel = undefined;
    const deadline = next();
    if (
      stopped ||
      deadline === undefined ||
      !Number.isFinite(deadline) ||
      !timers
    )
      return;
    const delay = Math.min(deadline - Date.now(), LONGEST_WAIT_MS);
    const handle = timers.setTimeout(refresh, Math.max(delay, least));
    cancel = () => timers.clearTimeout(handle);
  }

  async function claimDue() {
    claiming = true;
    let pause = SHORTEST_WAIT_MS;
    try {
      await claim();
    } catch (error) {
      pause = RETRY_MS;
      host.logger?.error("Could not record what came due", {
        error: String(error),
      });
    } finally {
      claiming = false;
    }
    wait(pause);
  }

  function refresh() {
    if (stopped || claiming) return;
    const deadline = next();
    if (
      deadline !== undefined &&
      Number.isFinite(deadline) &&
      deadline <= Date.now()
    )
      void claimDue();
    else wait(0);
  }

  const unsubscribe = host.lifecycle?.subscribe((current, previous) => {
    if (current.wakeSequence !== previous.wakeSequence) refresh();
  });
  refresh();
  return {
    refresh,
    stop() {
      stopped = true;
      cancel?.();
      unsubscribe?.();
    },
  };
}
