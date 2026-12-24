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
