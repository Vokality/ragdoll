/**
 * A tool and an interactive card share one activation's sample city readings.
 * The tool also places a single city's weather in the conversation.
 */
import {
  createExtension as defineExtension,
  type ExtensionHostEnvironment,
  type ExtensionView,
  type RagdollExtension,
  type ToolResult,
  createSlotState,
  type ListPanelConfig,
  z,
} from "@vokality/ragdoll-extensions";

export type TemperatureUnits = "celsius" | "fahrenheit";
const unitsSchema = z.enum(["celsius", "fahrenheit"]);

export interface WeatherExtensionConfig {
  defaultUnits?: TemperatureUnits;
}

export interface GetWeatherArgs {
  location: string;
  units?: TemperatureUnits;
}
const weatherArgs = z.strictObject({
  location: z.string().trim().min(1),
  units: unitsSchema.optional(),
});

export interface WeatherData {
  location: string;
  temperature: number;
  units: TemperatureUnits;
  condition: string;
  humidity: number;
}

const MOCK_WEATHER: Record<string, Omit<WeatherData, "location" | "units">> = {
  "new york": { temperature: 22, condition: "sunny", humidity: 45 },
  london: { temperature: 15, condition: "cloudy", humidity: 72 },
  tokyo: { temperature: 28, condition: "humid", humidity: 85 },
  sydney: { temperature: 19, condition: "partly cloudy", humidity: 60 },
  paris: { temperature: 18, condition: "rainy", humidity: 78 },
};

function getWeatherData(
  location: string,
  units: TemperatureUnits,
): WeatherData | null {
  const normalizedLocation = location.toLowerCase().trim();
  if (!Object.hasOwn(MOCK_WEATHER, normalizedLocation)) return null;
  const data = MOCK_WEATHER[normalizedLocation];

  if (!data) {
    return null;
  }

  let temperature = data.temperature;
  if (units === "fahrenheit") {
    temperature = Math.round((temperature * 9) / 5 + 32);
  }

  return {
    location: normalizedLocation,
    temperature,
    units,
    condition: data.condition,
    humidity: data.humidity,
  };
}

function formatUnits(units: TemperatureUnits): string {
  return units === "celsius" ? "°C" : "°F";
}

function weatherPanel(
  readings: Iterable<WeatherData>,
  show: (location: string, units: TemperatureUnits) => void,
): ListPanelConfig {
  return {
    type: "list",
    title: "Weather",
    draft: { label: "Try Paris", prompt: "Show me sample weather for Paris." },
    status: { label: "Sample data" },
    emptyMessage:
      "Ask for the weather in Paris, Tokyo, London, Sydney or New York.",
    sections: Array.from(readings, (reading) => {
      const next = reading.units === "celsius" ? "fahrenheit" : "celsius";
      return {
        id: reading.location,
        title: reading.location.replace(/\b\w/g, (letter) =>
          letter.toUpperCase(),
        ),
        items: [
          {
            id: "conditions",
            label: `${reading.temperature}${formatUnits(reading.units)} · ${reading.condition}`,
            sublabel: `Humidity ${reading.humidity}%`,
          },
        ],
        actions: [
          {
            id: "switch-units",
            label: "Switch units",
            onClick: () => show(reading.location, next),
          },
        ],
      };
    }),
  };
}

function reportPanelError(error: unknown) {
  console.error("Weather panel update failed", error);
}

/** The host saves the parameters and reopens this after a restart. */
const cityView: ExtensionView = {
  id: "city",
  label: "Weather",
  icon: "star",
  open: (params) => {
    const request = weatherArgs.required().safeParse(params);
    if (!request.success) return null;
    const { location, units } = request.data;
    const reading = getWeatherData(location, units);
    if (!reading) return null;
    const state = createSlotState(
      { visible: true, badge: null, panel: weatherPanel([reading], show) },
      reportPanelError,
    );
    function show(city: string, nextUnits: TemperatureUnits) {
      const next = getWeatherData(city, nextUnits);
      if (next) state.setPanel(weatherPanel([next], show));
    }
    return state;
  },
};

function resolveDefaultUnits(
  host: ExtensionHostEnvironment,
  factoryConfig: WeatherExtensionConfig,
): TemperatureUnits {
  const fromHost = host.config?.getValues().defaultUnits;
  if (fromHost === "celsius" || fromHost === "fahrenheit") {
    return fromHost;
  }
  return factoryConfig.defaultUnits ?? "celsius";
}

/**
 * Creates the weather extension with optional factory configuration.
 *
 * When the host grants `config`, `defaultUnits` is read from `host.config`
 * at tool execution time. Factory arguments apply only when host config is
 * absent (manual in-process registration).
 */
export function createExtension(
  config: WeatherExtensionConfig = {},
): RagdollExtension {
  return defineExtension({
    id: "weather",
    name: "Weather",
    version: "1.0.0",
    description: "Example weather lookup tools",
    optionalCapabilities: ["config"],
    createRuntime(host) {
      const readings = new Map<string, WeatherData>();
      const state = createSlotState(
        {
          visible: true,
          badge: null,
          panel: weatherPanel(readings.values(), show),
        },
        reportPanelError,
      );
      function show(location: string, units: TemperatureUnits) {
        const reading = getWeatherData(location, units);
        if (reading) {
          readings.set(reading.location, reading);
          state.setPanel(weatherPanel(readings.values(), show));
        }
        return reading;
      }
      return {
        views: [cityView],
        slots: [
          {
            id: "weather.main",
            label: "Weather",
            priority: 0,
            icon: "star",
            state,
          },
        ],
        tools: [
          {
            activity: { label: "Checking the weather", slotId: "weather.main" },
            definition: {
              type: "function",
              function: {
                name: "getWeather",
                description:
                  "Show sample weather for New York, London, Tokyo, Sydney or Paris. These are fixed examples. Use web search for live conditions.",
                parameters: {
                  type: "object",
                  properties: {
                    location: {
                      type: "string",
                      description:
                        "City name (e.g., 'New York', 'London', 'Tokyo')",
                    },
                    units: {
                      type: "string",
                      enum: unitsSchema.options,
                      description:
                        "Temperature units (default comes from host config)",
                    },
                  },
                  required: ["location"],
                },
              },
            },
            handler: async (args): Promise<ToolResult> => {
              const { location, units } = weatherArgs.parse(args);
              const resolvedUnits = units ?? resolveDefaultUnits(host, config);

              const weather = show(location, resolvedUnits);

              if (!weather) {
                return {
                  success: false,
                  error: `Weather data not available for '${location}'. Try: New York, London, Tokyo, Sydney, or Paris.`,
                };
              }

              return {
                success: true,
                data: { ...weather },
                view: {
                  id: cityView.id,
                  params: { location: weather.location, units: weather.units },
                },
              };
            },
            validate: (args) => {
              const result = weatherArgs.safeParse(args);
              return result.success
                ? { valid: true }
                : {
                    valid: false,
                    error: result.error.message,
                    retryable: true,
                  };
            },
          },
        ],
      };
    },
  });
}
