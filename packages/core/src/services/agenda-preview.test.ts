import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { openTestDb } from "../db/test-db.js";
import { getPublicAgenda } from "./agenda-service.js";

test("Agenda: Live-Termine haben Vorrang, das publizierte Jahresprogramm löst die Vorschau ab", async (t) => {
  const { db, close } = await openTestDb();
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-13T12:00:00Z") });
  const publish = (id: string, day: string, title: string, time = "09:00:00") => db.insertInto("agenda_events").values({
    event_id: id, title, start_date: day + " " + time, end_date: day + " 22:00:00",
    is_full_day: 0, date_label: day, detail_url: "https://tcwaidberg.ch/agenda/" + id, updated_at: day,
  }).execute();
  try {
    const value = await readFile(new URL("../../../../data/seeds/agenda-2027.json", import.meta.url), "utf8");
    await db.insertInto("settings").values({ key: "agenda_preview_2027", value }).execute();
    await publish("1", "2027-01-28", "Generalversammlung", "18:30:00");
    await publish("2", "2027-04-04", "Opening - Bereitstellung der Anlage");
    await publish("3", "2027-04-04", "Junioren-Anlass");
    const { events } = await getPublicAgenda(db);
    assert.equal(events.length, 17);
    assert.equal(events[0]?.detailUrl, "https://tcwaidberg.ch/agenda/1");
    assert.match(events[0]?.supplement ?? "", /Abendessen/);
    assert.equal(events[1]?.provisional, true);
    assert.equal(events[2]?.title, "Opening - Bereitstellung der Anlage");
    assert.equal(events[3]?.title, "Junioren-Anlass");
    assert.equal(events.find((event) => event.title.startsWith("Waidcup 2027"))?.dateLabel, "21.07.2027 - 25.07.2027");
    t.mock.timers.setTime(new Date("2027-05-01T12:00:00Z").getTime());
    assert.equal((await getPublicAgenda(db)).events[0]?.dateLabel, "01.05.2027 - 02.05.2027");
    await publish("4", "2027-07-21", "Turnier Waidcup");
    await publish("5", "2027-10-30", "Closing");
    assert.deepEqual((await getPublicAgenda(db)).events.map((event) => event.title), ["Turnier Waidcup", "Closing"]);
  } finally {
    await close();
  }
});
