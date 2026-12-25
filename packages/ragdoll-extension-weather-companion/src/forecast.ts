import { z, skySchema, type Sky } from "@vokality/ragdoll-extensions";

export type WeatherRequest = (
  url: string,
  init: RequestInit,
) => Promise<Response>;
export interface Place {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
}
const placeObjectSchema = z.strictObject({
  id: z.int().positive(),
  name: z.string().min(1).max(180),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export const placeSchema: z.ZodType<Place> = placeObjectSchema;
const time = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
const chance = z.number().min(0).max(100).nullable();
const temperature = z.number().min(-120).max(90);
const code = z.int().min(0).max(99);
export interface HourlyForecast {
  time: string;
  temperature: number;
  chance: number | null;
  sky: Sky;
}
export interface DailyForecast {
  date: string;
  low: number;
  high: number;
  sky: Sky;
  sunrise: string;
  sunset: string;
}
export interface Forecast {
  updated: number;
  time: string;
  night: boolean;
  temperature: number;
  sky: Sky;
  hours: HourlyForecast[];
  days: DailyForecast[];
}
export const forecastSchema: z.ZodType<Forecast> = z.strictObject({
  updated: z.number(),
  time,
  night: z.boolean(),
  temperature,
  sky: skySchema,
  hours: z
    .array(z.strictObject({ time, temperature, chance, sky: skySchema }))
    .length(24),
  days: z
    .array(
      z.strictObject({
        date: z.iso.date(),
        low: temperature,
        high: temperature,
        sky: skySchema,
        sunrise: time,
        sunset: time,
      }),
    )
    .length(7),
});
function sky(value: number): Sky {
  if (value <= 1) return "clear";
  if (value <= 3) return "cloud";
  if (value < 50) return "fog";
  if (value >= 95) return "storm";
  if ((value >= 71 && value <= 77) || value === 85 || value === 86)
    return "snow";
  return "rain";
}
export const SERVICE_UNAVAILABLE_ERROR =
  "Weather service unavailable. Try again later.";

async function load(
  request: WeatherRequest,
  url: URL,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await request(url.href, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    redirect: "error",
  });
  if (!response.ok) throw new Error(SERVICE_UNAVAILABLE_ERROR);
  return response.json();
}
const locations = z.object({
  results: z
    .array(
      placeObjectSchema
        .extend({
          admin1: z.string().optional(),
          country: z.string().optional(),
        })
        .strip(),
    )
    .max(5)
    .optional(),
});
export const NO_MATCHES_ERROR = "No matches. Try the city name or postal code.";

export async function findPlaces(
  request: WeatherRequest,
  query: string,
  signal: AbortSignal,
): Promise<Place[]> {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.search = new URLSearchParams({
    name: query,
    count: "5",
    language: "en",
    format: "json",
  }).toString();
  const { results } = locations.parse(await load(request, url, signal));
  if (!results?.length) throw new Error(NO_MATCHES_ERROR);
  return results.map(({ name, admin1, country, ...coordinates }) =>
    placeSchema.parse({
      ...coordinates,
      name: [...new Set([name, admin1, country].filter(Boolean))]
        .join(", ")
        .slice(0, 180),
    }),
  );
}
const responseSchema = z.object({
  current: z.object({
    time,
    temperature_2m: temperature,
    is_day: z.union([z.literal(0), z.literal(1)]),
    weather_code: code,
  }),
  hourly: z.object({
    time: z.array(time),
    temperature_2m: z.array(temperature),
    precipitation_probability: z.array(chance),
    weather_code: z.array(code),
  }),
  daily: z.object({
    time: z.array(z.iso.date()),
    temperature_2m_min: z.array(temperature),
    temperature_2m_max: z.array(temperature),
    sunrise: z.array(time),
    sunset: z.array(time),
    weather_code: z.array(code),
  }),
});
export async function getForecast(
  request: WeatherRequest,
  place: Place,
  signal: AbortSignal,
): Promise<Forecast> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: "temperature_2m,weather_code,is_day",
    hourly: "temperature_2m,precipitation_probability,weather_code",
    daily: "temperature_2m_min,temperature_2m_max,weather_code,sunrise,sunset",
    forecast_days: "7",
    timezone: "auto",
  }).toString();
  const { current, hourly, daily } = responseSchema.parse(
    await load(request, url, signal),
  );
  const start = hourly.time.findIndex((value) => value >= current.time);
  if (start < 0 || hourly.time.length < start + 24)
    throw new Error("Incomplete hourly forecast. Try again later.");
  return forecastSchema.parse({
    time: current.time,
    updated: Date.now(),
    night: !current.is_day,
    temperature: current.temperature_2m,
    sky: sky(current.weather_code),
    hours: hourly.time.slice(start, start + 24).map((time, i) => ({
      time,
      temperature: hourly.temperature_2m[start + i],
      chance: hourly.precipitation_probability[start + i],
      sky: sky(code.parse(hourly.weather_code[start + i])),
    })),
    days: daily.time.map((date, i) => ({
      date,
      low: daily.temperature_2m_min[i],
      high: daily.temperature_2m_max[i],
      sunrise: daily.sunrise[i],
      sunset: daily.sunset[i],
      sky: sky(code.parse(daily.weather_code[i])),
    })),
  });
}

export function outlook(forecast: Forecast): {
  rain: HourlyForecast | undefined;
  outside: HourlyForecast | undefined;
} {
  const hours = forecast.hours.slice(0, 4);
  const rain =
    hours.find((h) => h.sky === "storm") ??
    hours.find((h) => h.sky === "rain" || (h.chance ?? 0) >= 60);
  const outside = forecast.hours
    .filter((hour) => {
      const day = forecast.days.find((d) => d.date === hour.time.slice(0, 10));
      return (
        day &&
        hour.time >= day.sunrise &&
        hour.time < day.sunset &&
        ["clear", "cloud"].includes(hour.sky) &&
        (hour.chance ?? 100) < 35
      );
    })
    .sort(
      (a, b) => Math.abs(a.temperature - 21) - Math.abs(b.temperature - 21),
    )[0];
  return { rain, outside };
}

function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function segmentMatches(segment: string, query: string): boolean {
  const target = words(segment);
  const needle = words(query);
  if (!needle.length || needle.length > target.length) return false;
  return target.some((_, start) =>
    needle.every((word, i) => target[start + i] === word),
  );
}

export function placeMatchesHint(placeName: string, hint: string): boolean {
  const segments = placeName.split(",");
  const parts = hint
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return true;
  return parts.every((part) =>
    segments.some((segment) => segmentMatches(segment, part)),
  );
}

export function findMatchingPlace<T extends { place: Place }>(
  entries: readonly T[],
  query: string,
  hint?: string,
):
  | { status: "found"; entry: T }
  | { status: "missing" }
  | { status: "ambiguous"; matches: string[] } {
  const combined = hint ? `${query}, ${hint}` : query;
  const normalized = words(combined).join(" ");
  const exact = entries.filter(
    ({ place }) => words(place.name).join(" ") === normalized,
  );
  if (exact.length === 1 && exact[0])
    return { status: "found", entry: exact[0] };
  const matches = entries.filter(({ place }) =>
    placeMatchesHint(place.name, combined),
  );
  if (matches.length === 1 && matches[0])
    return { status: "found", entry: matches[0] };
  if (matches.length > 1)
    return {
      status: "ambiguous",
      matches: matches.map(({ place }) => place.name),
    };
  return { status: "missing" };
}
