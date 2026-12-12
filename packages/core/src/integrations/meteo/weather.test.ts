import assert from "node:assert/strict";
import { test } from "node:test";
import { WeatherService, currentWeatherFrom, weatherKind } from "./weather.js";

test("weatherKind: groups day and night symbols, clear sky at night", () => {
  assert.equal(weatherKind(1), "sun");
  assert.equal(weatherKind(101), "clear");
  assert.equal(weatherKind(105), "cloudy");
  assert.equal(weatherKind(17), "rain");
  assert.equal(weatherKind(99), null);
});

test("currentWeatherFrom: rounded temperature; stale or incomplete answers give nothing", () => {
  assert.deepEqual(currentWeatherFrom({ stale: false, current: { temperature: 1.6, icon: 2 } }), { temperature: 2, kind: "partly" });
  assert.equal(currentWeatherFrom({ stale: true, current: { temperature: 1.6, icon: 2 } }), null);
  assert.equal(currentWeatherFrom({ stale: false, current: { temperature: null, icon: 2 } }), null);
  assert.equal(currentWeatherFrom(null), null);
});

test("WeatherService: off without URL, failure gives null and is cached", async () => {
  assert.equal(await new WeatherService("", 8037).current(), null);
  let calls = 0;
  const failing = (async () => {
    calls++;
    throw new Error("down");
  }) as unknown as typeof fetch;
  const service = new WeatherService("http://meteo.test", 8037, failing);
  assert.equal(await service.current(), null);
  assert.equal(await service.current(), null);
  assert.equal(calls, 1);
});
