# Weather

Live forecasts, saved cities and rain alerts.

`get_weather` returns the forecast for the city saved on the card, or for any `city` it is given without saving that city. Searches send place text and forecasts send coordinates to [Open-Meteo](https://open-meteo.com/). Place data comes from [GeoNames](https://www.geonames.org/). Automatic refresh waits for a suitable connection and power state. Rain and storm notices are optional forecast hints. The default endpoint is for non-commercial use under [Open-Meteo’s terms](https://open-meteo.com/en/terms).

Register `createExtension()` with a host providing storage, logging and timers. Lumen users can turn this card off under Settings → Extensions → Features.
