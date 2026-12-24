import { expect, it, setSystemTime } from "bun:test";
import { companionHost } from "../../ragdoll-extensions/tests/companion-host.js";
import { virtualTimers } from "../../ragdoll-extensions/tests/virtual-timers.js";
import { createExtension } from "./index.js";

function forecast() {
  const dates = Array.from({ length: 7 }, (_, i) => "2026-12-0" + (i + 1));
  const hours = Array.from(
    { length: 24 },
    (_, i) => dates[0] + "T" + String(i).padStart(2, "0") + ":00",
  );
  return {
    current: { time: hours[0], temperature_2m: 20, is_day: 0, weather_code: 0 },
    hourly: {
      time: hours,
      temperature_2m: hours.map(() => 20),
      precipitation_probability: hours.map(() => 10),
      weather_code: hours.map((_, i) => (i === 1 ? 95 : 0)),
    },
    daily: {
      time: dates,
      temperature_2m_min: dates.map(() => 16),
      temperature_2m_max: dates.map(() => 26),
      sunrise: dates.map((d) => d + "T06:00"),
      sunset: dates.map((d) => d + "T18:00"),
      weather_code: dates.map(() => 3),
    },
  };
}
it("waits for a city, keeps the last good forecast offline, and respects power and connection changes", async () => {
  setSystemTime(new Date(2026, 11, 1, 0));
  try {
    const host = companionHost();
    const requests: string[] = [];
    let malformed = false;
    const extension = createExtension({
      request: async (url) => {
        requests.push(url);
        return Response.json(
          url.includes("geocoding-api")
            ? {
                results: [
                  {
                    name: "Paris",
                    country: "France",
                    id: 1,
                    latitude: 48.86,
                    longitude: 2.35,
                  },
                ],
              }
            : malformed
              ? {}
              : forecast(),
        );
      },
    });
    const { panel, stop } = await host.start(extension);
    expect(requests).toEqual([]);
    await panel().onSubmit?.("Paris");
    expect(panel().status?.label).toBe("Results for “Paris”");
    await panel().items?.[0]?.onClick?.();
    expect(panel().status?.label).toBe("Paris, France");
    expect(panel().scene?.caption?.label).toContain("20°C");
    expect(panel().items?.[1]?.label).toContain("Storms");
    expect(host.notifications).toEqual([]);
    await panel()
      .actions?.find((a) => a.id === "units")
      ?.onClick();
    expect(panel().scene?.caption?.label).toContain("68°F");
    await panel()
      .actions?.find((a) => a.id === "places")
      ?.onClick();
    await panel()
      .items?.find((i) => i.id === "alerts")
      ?.onClick?.();
    await panel()
      .actions?.find((a) => a.id === "back")
      ?.onClick();
    malformed = true;
    await expect(
      panel()
        .actions?.find((a) => a.id === "refresh")
        ?.onClick(),
    ).rejects.toThrow("unchanged");
    host.context.update({ connectivity: { link: "offline", cost: "unknown" } });
    await stop?.();
    const restored = await host.start(extension);
    expect(restored.panel().scene?.caption?.label).toContain("68°F");
    expect(restored.panel().status?.label).toContain("Offline");
    setSystemTime(new Date(2026, 11, 1, 2));
    host.context.update({
      appWindow: { focused: true, visibility: "visible" },
      power: { source: "battery", saver: "on" },
    });
    host.context.update({
      connectivity: { link: "available", cost: "metered" },
    });
    host.context.update({ power: { source: "external", saver: "off" } });
    expect(requests).toHaveLength(3);
    malformed = false;
    host.context.update({
      connectivity: { link: "available", cost: "unmetered" },
    });
    expect(requests).toHaveLength(4);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.notifications).toMatchObject([{ title: "Paris, France" }]);
    await restored
      .panel()
      .actions?.find((a) => a.id === "refresh")
      ?.onClick();
    expect(host.notifications).toMatchObject([{ title: "Paris, France" }]);
    await restored.stop?.();
    expect(host.scheduled.size).toBe(0);
  } finally {
    setSystemTime();
  }
});

it("keeps the saved forecast and explains a background update that fails", async () => {
  setSystemTime(new Date(2026, 11, 1, 0));
  try {
    const clock = virtualTimers();
    const host = companionHost({}, clock.timers);
    let answer = () => Response.json(forecast());
    const { panel, stop } = await host.start(
      createExtension({
        request: async (url) =>
          url.includes("geocoding-api")
            ? Response.json({
                results: [
                  {
                    name: "Paris",
                    country: "France",
                    id: 1,
                    latitude: 48.86,
                    longitude: 2.35,
                  },
                ],
              })
            : answer(),
      }),
    );
    host.context.update({
      appWindow: { focused: true, visibility: "visible" },
      connectivity: { link: "available", cost: "unmetered" },
    });
    await panel().onSubmit?.("Paris");
    await panel().items?.[0]?.onClick?.();
    for (const failed of [
      () => new Response("<html>", { status: 200 }),
      () => new Response("Busy", { status: 503 }),
    ]) {
      answer = failed;
      await clock.advanceTo(new Date(Date.now() + 65 * 60_000).toISOString());
      expect(panel().status?.label).toBe("Update failed · saved data");
      const source = panel().items?.find(({ id }) => id === "source");
      expect(source?.sublabel).toMatch(/Try again/);
      expect(source?.sublabel).not.toMatch(/Error|token|JSON/);
      expect(panel().scene?.caption?.label).toContain("20°C");
    }
    await stop?.();
    expect(clock.pending.size).toBe(0);
  } finally {
    setSystemTime();
  }
});

it("explains a failed lookup without technical details", async () => {
  const extension = createExtension({
    request: async () => {
      throw new TypeError("fetch failed");
    },
  });
  const { runTool, stop } = await companionHost().start(extension);
  expect(await runTool("get_weather", { city: "Lisbon" })).toMatchObject({
    success: false,
    error: "The weather service didn’t answer. Try again.",
  });
  await stop?.();
});

it("looks up a city for the assistant without saving it", async () => {
  const host = companionHost();
  const requests: string[] = [];
  const extension = createExtension({
    request: async (url) => {
      requests.push(url);
      return Response.json(
        url.includes("geocoding-api")
          ? {
              results: ["Portugal", "United States"].map((country, i) => ({
                name: "Lisbon",
                country,
                id: i + 1,
                latitude: 38.7 + i,
                longitude: -9.1,
              })),
            }
          : forecast(),
      );
    },
  });
  const { panel, runTool, stop } = await host.start(extension);
  expect(await runTool("get_weather", {})).toMatchObject({
    success: false,
    error: "No city is saved. Pass the city to look up.",
  });
  expect(await runTool("get_weather", { city: "Lisbon" })).toMatchObject({
    success: true,
    data: {
      location: "Lisbon, Portugal",
      otherMatches: ["Lisbon, United States"],
      temperature: 20,
      cached: false,
    },
  });
  expect(requests[1]).toContain("latitude=38.7");
  expect(panel().status?.label).toBe("Choose a city");
  host.context.update({ connectivity: { link: "offline", cost: "unknown" } });
  expect(await runTool("get_weather", { city: "Lisbon" })).toMatchObject({
    success: false,
    error: "You’re offline. Try again when connected.",
  });
  expect(requests).toHaveLength(2);
  await stop?.();
});

it("saves a city from chat, supports region disambiguation, and persists across restarts", async () => {
  const published: unknown[] = [];
  const host = companionHost({ publish: (summary) => published.push(summary) });
  const requests: string[] = [];
  const create = () =>
    createExtension({
      request: async (url) => {
        requests.push(url);
        if (url.includes("geocoding-api")) {
          const name = new URL(url).searchParams.get("name");
          if (name === "Paris") {
            return Response.json({
              results: [
                {
                  name: "Paris",
                  admin1: "Île-de-France",
                  country: "France",
                  id: 10,
                  latitude: 48.86,
                  longitude: 2.35,
                },
                {
                  name: "Paris",
                  admin1: "Texas",
                  country: "United States",
                  id: 11,
                  latitude: 33.66,
                  longitude: -95.56,
                },
              ],
            });
          }
          return Response.json({
            results: [
              {
                name: "Lisbon",
                country: "Portugal",
                id: 1,
                latitude: 38.72,
                longitude: -9.14,
              },
              {
                name: "Lisbon",
                admin1: "Ohio",
                country: "United States",
                id: 2,
                latitude: 40.77,
                longitude: -80.77,
              },
            ],
          });
        }
        return Response.json(forecast());
      },
    });

  const first = await host.start(create());
  expect(first.panel().status?.label).toBe("Choose a city");

  const saved = await first.runTool("save_weather_city", { city: "Lisbon" });
  expect(saved).toMatchObject({
    success: true,
    data: {
      location: "Lisbon, Portugal",
      otherMatches: ["Lisbon, Ohio, United States"],
      savedCities: [{ name: "Lisbon, Portugal", current: true }],
      cached: false,
      temperature: 20,
    },
  });
  expect(first.panel().status?.label).toBe("Lisbon, Portugal");
  expect(first.panel().scene?.caption?.label).toContain("20°C");
  expect(published.at(-1)).toMatchObject({
    title: "Weather",
    detail: expect.stringContaining("Lisbon, Portugal"),
  });

  // Unmatched region fails without saving a different city.
  expect(
    await first.runTool("save_weather_city", {
      city: "Paris",
      region: "Australia",
    }),
  ).toMatchObject({
    success: false,
    error: expect.stringContaining("Paris, Texas, United States"),
  });

  // Region parameter picks the right match directly.
  const texas = await first.runTool("save_weather_city", {
    city: "Paris",
    region: "Texas",
  });
  expect(texas).toMatchObject({
    success: true,
    data: {
      location: "Paris, Texas, United States",
      otherMatches: ["Paris, Île-de-France, France"],
      savedCities: [
        { name: "Paris, Texas, United States", current: true },
        { name: "Lisbon, Portugal", current: false },
      ],
    },
  });
  expect(first.panel().status?.label).toBe("Paris, Texas, United States");

  // Comma-qualified lookup also disambiguates without saving.
  expect(
    await first.runTool("get_weather", { city: "Paris, Ile-de-France" }),
  ).toMatchObject({
    success: true,
    data: { location: "Paris, Île-de-France, France" },
  });
  expect(first.panel().status?.label).toBe("Paris, Texas, United States");

  // get_weather with no arguments reads the newly saved active city.
  expect(await first.runTool("get_weather", {})).toMatchObject({
    success: true,
    data: { location: "Paris, Texas, United States" },
  });

  await first.stop?.();

  // Persists across restart.
  const second = await host.start(create());
  expect(second.panel().status?.label).toBe("Paris, Texas, United States");
  expect(await second.runTool("list_weather_cities", {})).toMatchObject({
    success: true,
    data: {
      cities: [
        { name: "Paris, Texas, United States", current: true },
        { name: "Lisbon, Portugal", current: false },
      ],
      unit: "C",
      alerts: false,
    },
  });
  await second.stop?.();
});

it("enforces the five-city limit, switches already-saved cities online or offline, and removes cities with confirmation", async () => {
  const host = companionHost();
  let forecastCalls = 0;
  const catalog: Record<
    string,
    { id: number; name: string; country: string; lat: number; lon: number }[]
  > = {
    Tokyo: [
      { id: 1, name: "Tokyo", country: "Japan", lat: 35.68, lon: 139.69 },
    ],
    Seoul: [
      { id: 2, name: "Seoul", country: "South Korea", lat: 37.56, lon: 126.97 },
    ],
    Oslo: [
      { id: 3, name: "Oslo", country: "Norway", lat: 59.91, lon: 10.75 },
    ],
    Lisbon: [
      { id: 4, name: "Lisbon", country: "Portugal", lat: 38.72, lon: -9.14 },
      {
        id: 5,
        name: "Lisbon",
        country: "United States",
        lat: 40.77,
        lon: -80.77,
      },
    ],
    Berlin: [
      { id: 6, name: "Berlin", country: "Germany", lat: 52.52, lon: 13.4 },
    ],
  };

  const extension = createExtension({
    request: async (url) => {
      if (url.includes("geocoding-api")) {
        const name = new URL(url).searchParams.get("name") ?? "";
        const matches = catalog[name] ?? [];
        return Response.json({
          results: matches.map((m) => ({
            id: m.id,
            name: m.name,
            country: m.country,
            latitude: m.lat,
            longitude: m.lon,
          })),
        });
      }
      forecastCalls += 1;
      return Response.json(forecast());
    },
  });

  const { panel, runTool, tools, stop } = await host.start(extension);
  for (const args of [
    { city: "Tokyo" },
    { city: "Seoul" },
    { city: "Oslo" },
    { city: "Lisbon", region: "Portugal" },
    { city: "Lisbon", region: "United States" },
  ]) {
    expect((await runTool("save_weather_city", args)).success).toBe(true);
  }
  expect(forecastCalls).toBe(5);

  // 6th new city fails before fetching a forecast.
  expect(await runTool("save_weather_city", { city: "Berlin" })).toMatchObject({
    success: false,
    error: "Remove a saved city before adding another.",
  });
  expect(forecastCalls).toBe(5);

  // Promoting an already-saved city succeeds even at the 5-city cap.
  expect(await runTool("save_weather_city", { city: "Tokyo" })).toMatchObject({
    success: true,
    data: { location: "Tokyo, Japan" },
  });
  expect(panel().status?.label).toBe("Tokyo, Japan");

  // Offline: switching to an already-saved city works; adding a new one fails.
  host.context.update({ connectivity: { link: "offline", cost: "unknown" } });
  expect(await runTool("save_weather_city", { city: "Seoul" })).toMatchObject({
    success: true,
    data: { location: "Seoul, South Korea", cached: true },
  });
  expect(panel().status?.label).toContain("Offline");
  expect(await runTool("save_weather_city", { city: "Berlin" })).toMatchObject({
    success: false,
    error: "You’re offline. Try again when connected.",
  });
  host.context.update({ connectivity: { link: "available", cost: "unmetered" } });

  // remove_weather_city is destructive and explains which saved city will be removed.
  const removeTool = tools.find(
    ({ definition }) => definition.function.name === "remove_weather_city",
  );
  expect(removeTool?.effect).toBe("destructive");
  expect(await removeTool?.confirmation?.({ city: "Oslo" })).toBe(
    "Remove “Oslo, Norway” from your saved cities?",
  );

  // Ambiguous removal fails without deleting either Lisbon.
  expect(
    await runTool("remove_weather_city", { city: "Lisbon" }),
  ).toMatchObject({
    success: false,
    error: expect.stringContaining("Lisbon, Portugal"),
  });

  // Removing a specific saved city makes room for Berlin.
  expect(
    await runTool("remove_weather_city", { city: "Lisbon, United States" }),
  ).toMatchObject({
    success: true,
    data: { removed: "Lisbon, United States" },
  });
  expect(await runTool("save_weather_city", { city: "Berlin" })).toMatchObject({
    success: true,
    data: { location: "Berlin, Germany" },
  });

  // Removing current city while viewing Hourly returns to Overview for the next saved city.
  await panel()
    .items?.find((i) => i.id === "outlook")
    ?.onClick?.();
  expect(panel().title).toBe("Hourly");
  await runTool("remove_weather_city", { city: "Berlin" });
  expect(panel().title).toBe("Weather");
  expect(panel().status?.label).toBe("Seoul, South Korea");

  // Removing all remaining cities returns the card to Places.
  for (const name of ["Seoul", "Tokyo", "Oslo", "Lisbon"]) {
    expect(
      (await runTool("remove_weather_city", { city: name })).success,
    ).toBe(true);
  }
  expect(panel().status?.label).toBe("Choose a city");
  expect(await runTool("remove_weather_city", { city: "Oslo" })).toMatchObject({
    success: false,
    error: "No saved city matches “Oslo”.",
  });
  await stop?.();
});

it("handles cancellation of save_weather_city without leaving the card busy", async () => {
  const host = companionHost();
  const pending = Promise.withResolvers<Response>();
  const extension = createExtension({
    request: (_url, init) =>
      new Promise<Response>((resolve, reject) => {
        init.signal?.addEventListener(
          "abort",
          () => reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError")),
          { once: true },
        );
        void pending.promise.then(resolve, reject);
      }),
  });
  const { panel, runTool, stop } = await host.start(extension);
  const controller = new AbortController();
  const call = runTool(
    "save_weather_city",
    { city: "Lisbon" },
    { signal: controller.signal },
  );
  controller.abort();
  expect(await call).toMatchObject({
    success: false,
    error: "Weather request cancelled.",
  });
  expect(panel().status?.label).toBe("Choose a city");
  await stop?.();
});

it("validates region-without-city and rejects overlapping save_weather_city updates", async () => {
  const host = companionHost();
  const pending = Promise.withResolvers<Response>();
  const extension = createExtension({
    request: () => pending.promise,
  });
  const { runTool, stop } = await host.start(extension);
  expect(await runTool("get_weather", { region: "Texas" })).toMatchObject({
    success: false,
    retryable: true,
  });
  expect(await runTool("save_weather_city", { city: "A" })).toMatchObject({
    success: false,
    retryable: true,
  });

  const first = runTool("save_weather_city", { city: "Lisbon" });
  expect(await runTool("save_weather_city", { city: "Paris" })).toMatchObject({
    success: false,
    error: "Please wait for the current weather update.",
  });
  pending.reject(new TypeError("offline"));
  await first;
  await stop?.();
});
