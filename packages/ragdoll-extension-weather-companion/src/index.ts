import {
  getForecast,
  findPlaces,
  outlook,
  placeSchema,
  forecastSchema,
  type Forecast,
  type Place,
  type WeatherRequest,
} from "./forecast.js";
import {
  createExtension as defineExtension,
  openLocalState,
  validatedTool,
  z,
  type ExtensionHostEnvironment,
  type ExtensionRuntimeContribution,
  type RagdollExtension,
} from "@vokality/ragdoll-extensions";
import {
  createSlotState,
  type SlotState,
  type ListPanelItem,
  type PanelAction,
} from "@vokality/ragdoll-extensions/slots";

const id = "weather-companion";
export function createExtension(config?: {
  request?: WeatherRequest;
}): RagdollExtension {
  return defineExtension({
    id,
    name: "Weather",
    version: "0.1.1",
    description: "Live forecasts, saved cities and rain alerts",
    requiredCapabilities: ["storage", "logger", "timers"],
    optionalCapabilities: [
      "dailyActivity",
      "lifecycle",
      "connectivity",
      "power",
      "appWindow",
      "notifications",
    ],
    createRuntime: (host) => createRuntime(host, config?.request ?? fetch),
  });
}
const stateSchema = z.strictObject({
  cities: z
    .array(z.strictObject({ place: placeSchema, forecast: forecastSchema }))
    .max(5),
  unit: z.enum(["C", "F"]),
  alerts: z.boolean(),
  lastAlert: z.string().optional(),
});
const labels = {
  clear: "Clear",
  cloud: "Cloudy",
  fog: "Fog",
  rain: "Rain",
  storm: "Thunderstorms",
  snow: "Snow",
};
const city = z.string().trim().min(2, "Enter at least two letters.").max(80);
const hour = (time: string) => time.slice(11);
const source = "Open-Meteo · GeoNames";
/** Whether the message was written for people, unlike a parsing or network failure. */
function isExplained(error: unknown): error is Error {
  return (
    error instanceof Error &&
    !(error instanceof z.ZodError) &&
    !(error instanceof TypeError) &&
    !(error instanceof SyntaxError) &&
    error.name !== "TimeoutError"
  );
}
async function createRuntime(
  host: ExtensionHostEnvironment,
  request: WeatherRequest,
): Promise<ExtensionRuntimeContribution> {
  const timers = host.timers;
  if (!timers) throw new Error("Weather requires timers.");
  const store = await openLocalState(host, id, stateSchema, {
    cities: [],
    alerts: false,
    unit: "C",
  });
  const lifetime = new AbortController();
  let view: "places" | "today" | "hourly" | "week" = store.get().cities.length
    ? "today"
    : "places";
  let search: { query: string; places: Place[] } | undefined;
  let busy = false;
  let problem = "";
  let retryAt = 0;
  const offline = () => host.connectivity?.getSnapshot().link === "offline";
  const stale = (forecast: Forecast) =>
    Date.now() - forecast.updated > 60 * 60 * 1000;
  const temp = (n: number) =>
    Math.round(store.get().unit === "C" ? n : n * 1.8 + 32) +
    "°" +
    store.get().unit;
  function outlookText(f: Forecast) {
    const { rain, outside } = outlook(f);
    const wet = rain
      ? (rain.sky === "storm" ? "Storms" : "Precipitation") +
        " possible at " +
        hour(rain.time)
      : "";
    const walk = outside
      ? "A dry spell " +
        (outside.time.slice(0, 10) === f.time.slice(0, 10)
          ? "today"
          : "tomorrow") +
        " at " +
        hour(outside.time)
      : "";
    return { wet, walk };
  }
  function describe(f: Forecast) {
    const { wet, walk } = outlookText(f);
    return [temp(f.temperature) + " · " + labels[f.sky], wet || walk]
      .filter(Boolean)
      .join(" · ");
  }
  function requireNetwork() {
    if (offline()) throw new Error("You’re offline. Try again when connected.");
    lifetime.signal.throwIfAborted();
  }
  /** Forecast for a city that isn't saved, for the assistant only. */
  async function lookUp(query: string) {
    requireNetwork();
    try {
      const [place, ...others] = await findPlaces(
        request,
        query,
        lifetime.signal,
      );
      return {
        location: place.name,
        otherMatches: others.map(({ name }) => name),
        cached: false,
        ...(await getForecast(request, place, lifetime.signal)),
        source,
      };
    } catch (error) {
      if (isExplained(error)) throw error;
      throw new Error("The weather service didn’t answer. Try again.");
    }
  }
  async function run(operation: () => Promise<void>) {
    if (busy) throw new Error("Please wait for the current weather update.");
    requireNetwork();
    busy = true;
    problem = "";
    render();
    try {
      await operation();
    } catch (error) {
      retryAt = Date.now() + 300000;
      if (isExplained(error)) throw error;
      throw new Error(
        "Weather unavailable. Your saved forecast is unchanged. Try again.",
      );
    } finally {
      busy = false;
      if (!lifetime.signal.aborted) render();
    }
  }
  async function select(place: Place, background = false) {
    await run(async () => {
      const forecast = await getForecast(request, place, lifetime.signal);
      lifetime.signal.throwIfAborted();
      const { rain } = outlook(forecast);
      const key = place.id + ":" + forecast.time.slice(0, 10) + ":" + rain?.sky;
      let notify = false;
      await store.update((old) => {
        const other = old.cities.filter((c) => c.place.id !== place.id);
        if (other.length >= 5)
          throw new Error("Remove a saved city before adding another.");
        notify = !!rain && old.alerts && old.lastAlert !== key;
        return {
          ...old,
          cities: [{ place, forecast }, ...other],
          lastAlert: notify ? key : old.lastAlert,
        };
      });
      if (!background) {
        view = "today";
        search = undefined;
      }
      retryAt = 0;
      if (notify && !lifetime.signal.aborted)
        host.notifications?.({
          title: place.name,
          body: describe(forecast) + " local time.",
        });
    });
  }
  function navigate(next: typeof view) {
    view = next;
    search = undefined;
    render();
  }
  function card(): SlotState {
    const { cities, unit, alerts } = store.get();
    const current = cities[0];
    const items: ListPanelItem[] = [];
    const actions: PanelAction[] = [];
    const status = {
      label: busy
        ? "Updating…"
        : offline()
          ? current
            ? "Offline · saved data"
            : "Offline"
          : problem
            ? "Update failed · saved data"
            : search
              ? "Results for “" + search.query + "”"
              : current
                ? current.place.name
                : "Choose a city",
    };
    if (view === "places" || !current) {
      for (const place of search?.places ?? [])
        items.push({
          id: "match-" + place.id,
          label: place.name,
          actionLabel: "Save & show",
          onClick: () => select(place),
        });
      for (const { place } of cities)
        items.push({
          id: "city-" + place.id,
          label: place.name,
          actionLabel: current?.place.id === place.id ? "Current" : "Show",
          onClick: async () => {
            if (busy) throw new Error("Wait for the current update to finish.");
            problem = "";
            retryAt = 0;
            await store.update((old) => ({
              ...old,
              cities: [
                ...old.cities.filter((c) => c.place.id === place.id),
                ...old.cities.filter((c) => c.place.id !== place.id),
              ],
            }));
            navigate("today");
            refresh();
          },
        });
      if (current) {
        if (host.notifications)
          items.push({
            id: "alerts",
            label: "Rain & storm heads-up",
            sublabel: "Forecast only · active city · next four hours",
            actionLabel: alerts ? "Turn off" : "Turn on",
            onClick: async () => {
              await store.update((old) => ({ ...old, alerts: !old.alerts }));
            },
          });
        actions.push(
          { id: "back", label: "Forecast", onClick: () => navigate("today") },
          {
            id: "remove-" + current.place.id,
            label: "Remove current",
            variant: "danger",
            disabled: busy,
            onClick: async () => {
              await store.update((old) => ({
                ...old,
                cities: old.cities.filter(
                  (c) => c.place.id !== current.place.id,
                ),
              }));
              navigate("places");
              refresh();
            },
          },
        );
      }
      items.push({
        id: "source",
        label: source,
        sublabel:
          "Search sends a city or postal code to Open-Meteo. Save up to five cities on this device.",
      });
      return {
        visible: true,
        badge: null,
        panel: {
          type: "list",
          title: "Weather",
          status,
          entry: {
            id: "city",
            placeholder: "City or postal code",
            maxLength: 80,
            label: "Find",
          },
          onSubmit: async (query) => {
            if (query.trim().length < 2)
              throw new Error("Enter at least two letters.");
            await run(async () => {
              const name = city.parse(query);
              search = {
                query: name,
                places: await findPlaces(request, name, lifetime.signal),
              };
            });
          },
          items,
          actions,
        },
      };
    }
    const { place, forecast: f } = current;
    const stamp = f.time.replace("T", " ");
    const cached = offline() || problem || stale(f);
    const day = f.days[0];
    if (view === "today") {
      if (day)
        items.push({
          id: "today",
          label: temp(day.low) + " to " + temp(day.high),
          sublabel:
            "Sunrise " + hour(day.sunrise) + " · Sunset " + hour(day.sunset),
          actionLabel: "7 days",
          onClick: () => navigate("week"),
        });
      const { outside, rain } = outlook(f);
      items.push({
        id: "outlook",
        label: rain ? outlookText(f).wet : "Next 24 hours",
        sublabel: outside
          ? "Dry daylight window · " +
            outside.time.replace("T", " ") +
            " · " +
            temp(outside.temperature)
          : "No clear dry spell in daylight",
        actionLabel: "Hourly",
        onClick: () => navigate("hourly"),
      });
      actions.push(
        { id: "places", label: "Places", onClick: () => navigate("places") },
        {
          id: "units",
          label: "°" + (unit === "C" ? "F" : "C"),
          onClick: async () => {
            await store.update((old) => ({
              ...old,
              unit: unit === "C" ? "F" : "C",
            }));
          },
        },
        {
          id: "refresh",
          label: "Refresh",
          disabled: busy || offline(),
          onClick: () => select(place),
        },
      );
    } else {
      if (view === "week")
        for (const d of f.days)
          items.push({
            id: d.date,
            label:
              new Date(d.date + "T12:00").toLocaleDateString(undefined, {
                weekday: "short",
                day: "numeric",
                month: "short",
              }) +
              " · " +
              labels[d.sky],
            sublabel:
              temp(d.low) +
              " to " +
              temp(d.high) +
              " · " +
              hour(d.sunrise) +
              " – " +
              hour(d.sunset),
          });
      else
        for (const h of f.hours)
          items.push({
            id: h.time,
            label:
              hour(h.time) +
              " · " +
              temp(h.temperature) +
              " · " +
              labels[h.sky],
            sublabel:
              h.chance === null
                ? "Precipitation unknown"
                : h.chance + "% precipitation",
          });
      actions.push({
        id: "today",
        label: "Overview",
        onClick: () => navigate("today"),
      });
    }
    items.push({
      id: "source",
      label: source,
      sublabel: problem || "Local times for " + place.name,
    });
    return {
      visible: true,
      badge: null,
      panel: {
        type: "list",
        title:
          view === "today" ? "Weather" : view === "week" ? "7 days" : "Hourly",
        status,
        scene:
          view === "today"
            ? {
                sky: f.sky,
                night: f.night,
                caption: {
                  label: temp(f.temperature) + " · " + labels[f.sky],
                  detail: (cached ? "Saved · " : "") + stamp + " local time",
                },
              }
            : undefined,
        items,
        actions,
      },
    };
  }
  const slot = createSlotState(card(), (error) =>
    host.logger?.error(String(error)),
  );
  function availability() {
    const city = store.get().cities[0];
    if (offline()) return "offline";
    return city && stale(city.forecast) ? "saved" : "current";
  }
  let lastAvailability = availability();
  function render() {
    lastAvailability = availability();
    slot.replaceState(card());
    const current = store.get().cities[0];
    if (!current) {
      host.dailyActivity?.publish?.(null);
      return;
    }
    const { place, forecast: f } = current;
    const saved = offline() || problem || stale(f);
    host.dailyActivity?.publish?.({
      title: "Weather",
      detail: (
        (saved ? "Saved " + f.time.replace("T", " ") + " · " : "") +
        place.name +
        " · " +
        (saved ? temp(f.temperature) + " · " + labels[f.sky] : describe(f))
      ).slice(0, 300),
      sky: saved ? undefined : f.sky,
      night: saved ? undefined : f.night,
    });
  }
  function refresh() {
    if (lifetime.signal.aborted || busy) return;
    if (availability() !== lastAvailability) render();
    const current = store.get().cities[0];
    const power = host.power?.getSnapshot();
    const window = host.appWindow?.getSnapshot();
    if (
      !current ||
      offline() ||
      Date.now() < retryAt ||
      host.lifecycle?.getSnapshot().phase === "suspending" ||
      host.connectivity?.getSnapshot().cost === "metered" ||
      power?.saver === "on" ||
      (window && !window.focused && !store.get().alerts)
    )
      return;
    if (
      Date.now() - current.forecast.updated <
      (power?.source === "battery" ? 60 : 30) * 60000
    )
      return;
    void select(current.place, true).catch((error) => {
      if (!lifetime.signal.aborted) {
        problem = error instanceof Error ? error.message : String(error);
        render();
      }
    });
  }
  store.subscribe(render);
  const stops = [
    host.lifecycle,
    host.connectivity,
    host.power,
    host.appWindow,
  ].map((signal) => signal?.subscribe(refresh));
  const tick = timers.setInterval(refresh, 10 * 60000);
  render();
  refresh();
  return {
    slots: [
      {
        id: id + ".main",
        label: "Weather",
        icon: "forecast",
        priority: 62,
        state: slot,
      },
    ],
    tools: [
      validatedTool(
        "get_weather",
        "Return a live forecast for a city, or the city saved on the Weather card when none is given. Includes the local observation time, Celsius temperatures and precipitation percentages for 24 hours, and the next 7 days. Prefer this to a web search for weather. Looking up a city does not save it.",
        {
          type: "object",
          properties: {
            city: {
              type: "string",
              maxLength: 80,
              description:
                "City name or postal code alone, such as “Lisbon”. Leave it out for the saved city.",
            },
          },
          additionalProperties: false,
        },
        z.strictObject({ city: city.optional() }),
        async ({ city: query }) => {
          if (query) return lookUp(query);
          const current = store.get().cities[0];
          if (!current)
            throw new Error("No city is saved. Pass the city to look up.");
          const { place, forecast } = current;
          return {
            location: place.name,
            cached: !!(offline() || problem || stale(forecast)),
            ...forecast,
            source,
          };
        },
      ),
    ],
    dispose() {
      lifetime.abort();
      timers.clearInterval(tick);
      for (const stop of stops) stop?.();
      return store.close();
    },
  };
}
