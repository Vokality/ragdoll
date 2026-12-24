# Weather

Live forecasts, saved cities and rain alerts.

`get_weather` returns the forecast for the city saved on the card, or for any `city` it is given without saving that city. `save_weather_city` saves a city (up to five) and makes it the current city on the card, `list_weather_cities` lists saved cities, and `remove_weather_city` removes a saved city after user approval. Searches send place text and forecasts send coordinates to [Open-Meteo](https://open-meteo.com/). Place data comes from [GeoNames](https://www.geonames.org/). Automatic refresh waits for a suitable connection and power state. Rain and storm notices are optional forecast hints. The default endpoint is for non-commercial use under [Open-Meteo’s terms](https://open-meteo.com/en/terms).

Register `createExtension()` with a host providing storage, logging and timers. Lumen users can turn this card off under Settings → Extensions → Features.
