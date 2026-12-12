/**
 * Data only the start page needs: weather at the club (meteo-hub, server-side with cache) and the
 * next helper event. Courts, Interclub and agenda come from their existing routes.
 */
import type { FastifyInstance } from "fastify";
import { WeatherService, nextHelferEvent, type AppConfig, type TcwDb } from "@tcw/core";

export function registerStartRoutes(app: FastifyInstance, config: AppConfig, database: TcwDb): void {
  const weather = new WeatherService(config.meteoHubUrl, config.meteoPlz);
  if (config.meteoHubUrl === "") app.log.warn("METEO_HUB_URL nicht gesetzt: die Startseite zeigt kein Wetter");
  app.get("/api/weather", async () => ({ weather: await weather.current() }));
  app.get("/api/helfer-next", async () => ({ event: await nextHelferEvent(database, new Date()) }));
}
