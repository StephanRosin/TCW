/**
 * Hintergrund-Jobs des Admin-Prozesses: stündlicher ClubResult-Import der
 * Spieltermine und Turnier-Polling (mit Jitter, damit Swisstennis nicht mit
 * Request-Spitzen belastet wird). Fehler werden geloggt, alte Daten bleiben
 * bei Fehlern erhalten.
 *
 * Zur Schonung der Swisstennis-API laufen die Swisstennis-Jobs nur tagsüber
 * (Nachtruhe 23–09 Uhr); der Interclub-Import läuft stündlich in der Saison
 * (Mai–Juni) und täglich im März/April, wenn SwissTennis die Spieltermine
 * veröffentlicht. Die Agenda (kein Swisstennis) ist davon ausgenommen.
 */
import {
  applyCmReservationDates,
  closeEndedWaitlists,
  deliverDue,
  purgeIdentity,
  purgeOutbox,
  queueReminders,
  transportFor,
  brevoKeyAlive,
  createAgendaImporter,
  createMatchesImporter,
  createTournamentService,
  fetchWebcamSnapshot,
  syncPlayerMatches,
  syncFailures,
  writeWebcamSnapshot,
  type AppConfig,
  type TcwDb,
  MatchesNotPublishedError,
} from "@tcw/core";
import type { FastifyBaseLogger } from "fastify";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// Webcam: ein zentraler Abruf alle 10 s, den beide Seiten aus dem Cache
// ausliefern (Kamera-Last unabhängig von der Zuschauerzahl).
const WEBCAM_INTERVAL_MS = 10_000;
// Turniere alle 30 Minuten: hält Waidcup-Live-Board und Resultate aktuell.
const TOURNAMENT_INTERVAL_MS = 30 * 60 * 1000;
const INITIAL_DELAY_MS = 5_000;
const MAIL_INTERVAL_MS = 30_000;
const MATCHES_JITTER_MS = 5 * 60 * 1000;
const TOURNAMENT_JITTER_MS = 10 * 60 * 1000;
const AGENDA_JITTER_MS = 15 * 60 * 1000;
const PLAYER_MATCHES_JITTER_MS = 8 * 60 * 1000;

// Nachtruhe: zwischen 23:00 und 09:00 (Serverzeit = CH-Zeit) keine
// Swisstennis-Abrufe – spart Calls und Laufzeit, wenn ohnehin niemand spielt.
const QUIET_START_HOUR = 23;
const QUIET_END_HOUR = 9;
// Interclub-Saison: Mai + Juni stündlich. März/April einmal täglich, damit neu veröffentlichte
// Spieltermine von selbst erscheinen (der Doppelt-Schutz im Import verhindert, dass noch die
// Vorsaison unter dem neuen Jahr landet). Juli–Februar ändert sich nichts. 0 = Januar.
const INTERCLUB_MONTHS = new Set([4, 5]);
const INTERCLUB_PRESEASON_MONTHS = new Set([2, 3]);

function jitter(maxMs: number): number {
  return Math.floor(Math.random() * maxMs);
}

function isQuietHour(date = new Date()): boolean {
  const hour = date.getHours();
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

function isInterclubSeason(date = new Date()): boolean {
  return INTERCLUB_MONTHS.has(date.getMonth());
}

function isInterclubPreseason(date = new Date()): boolean {
  return INTERCLUB_PRESEASON_MONTHS.has(date.getMonth());
}

function scheduleRecurring(task: () => Promise<void>, intervalMs: number, jitterMs: number, signal: AbortSignal): void {
  let timer: NodeJS.Timeout | undefined;
  const run = (): void => {
    // The tasks catch and log their own errors; finally only reschedules.
    void task().finally(() => {
      if (!signal.aborted) timer = setTimeout(run, intervalMs + jitter(jitterMs)).unref();
    });
  };
  timer = setTimeout(run, INITIAL_DELAY_MS + jitter(jitterMs)).unref();
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
}

/** Startet die Jobs; die zurueckgegebene Funktion stoppt sie (onClose). */
export function startBackgroundJobs(
  config: AppConfig,
  database: TcwDb,
  logger: FastifyBaseLogger,
): () => void {
  if (!config.enableBackgroundJobs) {
    logger.info("Hintergrund-Jobs sind deaktiviert (IC_ENABLE_JOBS=false).");
    return () => {};
  }
  const stop = new AbortController();

  const matchesImporter = createMatchesImporter(config, database);
  const tournamentService = createTournamentService(config, database);
  const agendaImporter = createAgendaImporter(config, database);

  let lastPreseasonDay = "";
  scheduleRecurring(
    async () => {
      if (isQuietHour()) return;
      if (!isInterclubSeason()) {
        if (!isInterclubPreseason()) return;
        const today = new Date().toDateString();
        if (today === lastPreseasonDay) return; // Vorsaison: einmal am Tag
      }
      // Erst nach einer Antwort von SwissTennis als erledigt merken: ein Netzfehler wird in der naechsten Stunde wiederholt.
      const markDone = (): void => {
        if (!isInterclubSeason()) lastPreseasonDay = new Date().toDateString();
      };
      try {
        const count = await matchesImporter.importMatches();
        markDone();
        logger.info(`Spieltermine importiert: ${count} Einträge.`);
      } catch (error) {
        // In der Saison (Mai/Juni) ist ein leerer ClubResult auffällig: Warnung, aber kein Datenverlust.
        if (error instanceof MatchesNotPublishedError) {
          markDone();
          if (isInterclubSeason()) logger.warn(error.message);
          else logger.info(error.message); // März/April: der Normalfall vor der Veröffentlichung
        }
        else logger.error({ err: error }, "Spieltermin-Import fehlgeschlagen – bestehende Daten bleiben erhalten.");
      }
    },
    HOUR_MS,
    MATCHES_JITTER_MS,
    stop.signal,
  );

  scheduleRecurring(
    async () => {
      if (isQuietHour()) return;
      try {
        const results = await tournamentService.refreshAllActive({
          resolvePlayerUrls: config.resolvePlayerUrls,
        });
        const total = results.reduce((sum, result) => sum + result.matches, 0);
        logger.info(`Turniere aktualisiert: ${results.length} Turniere, ${total} Matches.`);
        // Swisstennis liefert für die CM nur Deadlines; die echten Spieltermine
        // stehen als bestätigte Reservationen in der CM-Platz-DB. Nach jedem
        // Import (der die Termine zurücksetzt) erneut auf die offenen CM-Partien
        // schreiben. Getrennt gefangen, damit ein Fehler die Turniere nicht kippt.
        try {
          const cm = await applyCmReservationDates(database, config.cmPlatzDbPath);
          if (cm.reservations > 0) {
            logger.info(
              `CM-Termine übernommen: ${cm.matchesUpdated} Matches, ${cm.bracketNodesUpdated} Tableau-Knoten ` +
                `(aus ${cm.reservations} bestätigten Reservationen).`,
            );
          }
        } catch (error) {
          logger.error({ err: error }, "CM-Termin-Übernahme fehlgeschlagen – Turnierdaten bleiben erhalten.");
        }
      } catch (error) {
        logger.error({ err: error }, "Turnier-Polling fehlgeschlagen – bestehende Daten bleiben erhalten.");
      }
    },
    TOURNAMENT_INTERVAL_MS,
    TOURNAMENT_JITTER_MS,
    stop.signal,
  );

  scheduleRecurring(
    async () => {
      try {
        const count = await agendaImporter.importAgenda();
        logger.info(`Agenda importiert: ${count} Events.`);
      } catch (error) {
        logger.error({ err: error }, "Agenda-Import fehlgeschlagen – bestehende Daten bleiben erhalten.");
      }
    },
    DAY_MS,
    AGENDA_JITTER_MS,
    stop.signal,
  );

  // Spielermatches inkrementell: nur neue/geänderte Begegnungen, gedeckelt und
  // mit 4s Pause zwischen Abrufen, damit Swisstennis nicht belastet wird.
  scheduleRecurring(
    async () => {
      if (isQuietHour()) return;
      try {
        const report = await syncPlayerMatches(database, config, {
          delayMs: 4_000,
          maxEncounters: 20,
          maxUrlLookups: 25,
          resolveUrls: true,
          log: (message) => logger.debug(message),
        });
        if (syncFailures(report) > 0) logger.warn({ report }, "Spielermatches nur teilweise synchronisiert (Teilerfolg).");
        else logger.info({ report }, "Spielermatches synchronisiert.");
      } catch (error) {
        logger.error({ err: error }, "Spielermatches-Sync fehlgeschlagen – bestehende Daten bleiben erhalten.");
      }
    },
    HOUR_MS,
    PLAYER_MATCHES_JITTER_MS,
    stop.signal,
  );

  // Webcam-Poller: rund um die Uhr, kein Nachtruhe-/Saison-Gate (lokale Kamera,
  // keine Swisstennis-Last). Fehler nur auf debug – das letzte Bild bleibt.
  scheduleRecurring(
    async () => {
      try {
        const frame = await fetchWebcamSnapshot();
        writeWebcamSnapshot(config, frame.body);
      } catch (error) {
        logger.debug({ err: error }, "Webcam-Snapshot fehlgeschlagen – letztes Bild bleibt erhalten.");
      }
    },
    WEBCAM_INTERVAL_MS,
    0,
    stop.signal,
  );

  // Helfer: reserve entries end with their day (no external load, so no quiet hours).
  scheduleRecurring(
    async () => {
      try {
        const closed = await closeEndedWaitlists(database, new Date());
        if (closed > 0) logger.info(`Helfer: ${closed} Reserve-Einträge nach dem Anlass geschlossen.`);
        const purged = await purgeIdentity(database, new Date());
        if (purged > 0) logger.info(`Helfer: ${purged} abgelaufene Links, Geräte und Zähler entfernt.`);
        const mails = await purgeOutbox(database, new Date());
        if (mails > 0) logger.info(`Helfer: ${mails} alte Mails aus dem Postausgang entfernt.`);
      } catch (error) {
        logger.error({ err: error }, "Helfer: Aufräumen (Reserve, Links, Geräte) fehlgeschlagen.");
      }
    },
    DAY_MS,
    0,
    stop.signal,
  );

  // Helfer reminders: hourly, queued from 08:00 Zurich for the day after tomorrow (idempotent per person and day).
  scheduleRecurring(
    async () => {
      try {
        const queued = await queueReminders(database, new Date());
        if (queued > 0) logger.info(`Helfer: ${queued} Erinnerungen in den Postausgang gelegt.`);
      } catch (error) {
        logger.error({ err: error }, "Helfer: Erinnerungen nicht erstellt.");
      }
    },
    HOUR_MS,
    0,
    stop.signal,
  );

  // Helfer mails: the outbox every 30 s. Mail off: nothing goes out, the daily purge drops what expires.
  const transport = transportFor(config.mail);
  if (transport) {
    scheduleRecurring(
      async () => {
        try {
          const report = await deliverDue(database, { transport, origin: config.mail.helferOrigin, now: new Date(), log: (message) => logger.warn(message) });
          if (report.sent + report.dropped + report.failed > 0) logger.info(`Helfer-Mails: ${report.sent} gesendet, ${report.dropped} verworfen, ${report.failed} fehlgeschlagen.`);
        } catch (error) {
          logger.error({ err: error }, "Helfer-Mails: Postausgang nicht lesbar.");
        }
      },
      MAIL_INTERVAL_MS,
      0,
      stop.signal,
    );
  }

  // Brevo: a key unused for 90 days is deleted (winter without events), so touch it daily.
  if (config.mail.mode === "brevo") {
    scheduleRecurring(
      async () => {
        if (!(await brevoKeyAlive(config.mail.brevoApiKey))) logger.error("Brevo: API-Schlüssel abgelehnt oder nicht erreichbar – Helfer-Mails gehen nicht raus.");
      },
      DAY_MS,
      0,
      stop.signal,
    );
  }

  logger.info(
    "Hintergrund-Jobs gestartet (Spieltermine + Turniere + Spielermatches stündlich, Agenda täglich, " +
      "Webcam alle 10 s, Helfer-Reserve täglich; Swisstennis-Jobs pausieren 23–09 Uhr, Interclub nur Mai–Juni).",
  );
  return () => stop.abort();
}
