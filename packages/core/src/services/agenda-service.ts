/**
 * Vereins-Agenda: täglicher Import von tcwaidberg.ch und öffentliche Anzeige.
 *
 * Angezeigt werden nur laufende oder bevorstehende Events (Enddatum ≥ jetzt),
 * sortiert nach Startdatum. Bei Importfehlern bleiben die alten Daten erhalten.
 */
import { toErrorMessage, type AgendaEvent, type AgendaResponse } from "@tcw/shared";
import type { AppConfig } from "../config.js";
import type { TcwDb } from "../db/kysely.js";
import { includePreview } from "./agenda-preview.js";
import { fetchAgendaEvents, type AgendaEventRecord } from "../integrations/tcw-agenda/agenda-source.js";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}
function localDateIso(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
function localDateTime(date: Date): string {
  return `${localDateIso(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

async function writeAgenda(database: TcwDb, events: AgendaEventRecord[]): Promise<void> {
  const now = new Date().toISOString();
  await database.transaction().execute(async (trx) => {
    await trx.deleteFrom("agenda_events").execute();
    await trx
      .insertInto("agenda_events")
      .values(
        events.map((event, index) => ({
          event_id: event.eventId,
          title: event.title,
          start_date: event.startDate,
          end_date: event.endDate,
          is_full_day: event.isFullDay ? 1 : 0,
          date_label: event.dateLabel,
          registration_label: event.registrationLabel,
          category: event.category,
          detail_url: event.detailUrl,
          sort_order: index,
          updated_at: now,
        })),
      )
      .execute();
    await trx
      .insertInto("import_state")
      .values({ key: "agenda", updated_at: now, source: "tcw-agenda", last_run_at: now, last_error: "" })
      .onConflict((oc) =>
        oc.column("key").doUpdateSet((eb) => ({
          updated_at: eb.ref("excluded.updated_at"),
          source: eb.ref("excluded.source"),
          last_run_at: eb.ref("excluded.last_run_at"),
          last_error: "",
        })),
      )
      .execute();
  });
}

async function recordAgendaError(database: TcwDb, message: string): Promise<void> {
  await database
    .insertInto("import_state")
    .values({ key: "agenda", updated_at: "", source: "tcw-agenda", last_run_at: new Date().toISOString(), last_error: message })
    .onConflict((oc) =>
      oc.column("key").doUpdateSet((eb) => ({
        last_run_at: eb.ref("excluded.last_run_at"),
        last_error: eb.ref("excluded.last_error"),
      })),
    )
    .execute();
}

export interface AgendaImporter {
  importAgenda(): Promise<number>;
}

export function createAgendaImporter(config: AppConfig, database: TcwDb): AgendaImporter {
  return {
    async importAgenda() {
      try {
        const events = await fetchAgendaEvents(config.swisstennisTimeoutMs, localDateIso(new Date()));
        if (events.length === 0) {
          throw new Error("Agenda lieferte keine Events.");
        }
        await writeAgenda(database, events);
        return events.length;
      } catch (error) {
        await recordAgendaError(database, toErrorMessage(error));
        throw error;
      }
    },
  };
}

interface AgendaRow {
  start_date: string;
  title: string;
  date_label: string;
  registration_label: string;
  category: string;
  detail_url: string;
}

function toAgendaEvent(row: AgendaRow): AgendaEvent {
  return {
    dateLabel: row.date_label,
    title: row.title,
    category: row.category,
    registrationLabel: row.registration_label,
    detailUrl: row.detail_url,
  };
}

/** Laufende und bevorstehende Events (Enddatum ≥ jetzt), nach Startdatum sortiert. */
export async function getPublicAgenda(database: TcwDb): Promise<AgendaResponse> {
  // sort_order is unique per import, so it is the full tiebreaker.
  const now = localDateTime(new Date());
  const rows: AgendaRow[] = await database
    .selectFrom("agenda_events")
    .select(["start_date", "title", "date_label", "registration_label", "category", "detail_url"])
    .where("end_date", ">=", now)
    .orderBy("start_date", "asc")
    .orderBy("sort_order", "asc")
    .execute();
  const importState = await database
    .selectFrom("import_state")
    .select("updated_at")
    .where("key", "=", "agenda")
    .executeTakeFirst();
  const live = rows.map((row) => ({ start: row.start_date, event: toAgendaEvent(row) }));
  return { events: await includePreview(database, live, now), updatedAt: importState?.updated_at ?? "" };
}
