import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../db/test-db.js";
import { readPresentPersonKeys, setWaidcupCheckin } from "./waidcup-checkin-service.js";
import { changeWaidcupDesk, setWaidcupPayment } from "./waidcup-payments-service.js";

const TID = 4711;
const DAY = "2027-07-16";
const AT = "2027-07-16T09:00:00.000Z";
const KEY = "anna muster";

async function state(db: Awaited<ReturnType<typeof openTestDb>>["db"]) {
  const row = await db.selectFrom("waidcup_payments").select("status").where("tournament_id", "=", TID).where("person_key", "=", KEY).executeTakeFirst();
  return { status: row?.status ?? "open", present: (await readPresentPersonKeys(db, TID, DAY)).has(KEY) };
}

test("changeWaidcupDesk: setzt Anwesenheit zurück, wenn der Stand noch stimmt", async () => {
  const { db, close } = await openTestDb();
  try {
    await setWaidcupCheckin(db, TID, KEY, DAY, true, AT);
    const ok = await changeWaidcupDesk(db, TID, KEY, DAY, { status: "open", present: true }, { status: "open", present: false }, AT);
    assert.equal(ok, true);
    assert.deepEqual(await state(db), { status: "open", present: false });
  } finally {
    await close();
  }
});

// Review 6bbe379, Befund 2: anwesend markiert, danach bezahlt, dann das alte „Anwesend · Rückgängig".
test("changeWaidcupDesk: eine spätere Zahlung bleibt bezahlt, nichts wird geschrieben", async () => {
  const { db, close } = await openTestDb();
  try {
    await setWaidcupCheckin(db, TID, KEY, DAY, true, AT);
    await setWaidcupPayment(db, TID, KEY, "paid", AT);
    const ok = await changeWaidcupDesk(db, TID, KEY, DAY, { status: "open", present: true }, { status: "open", present: false }, AT);
    assert.equal(ok, false);
    assert.deepEqual(await state(db), { status: "paid", present: true });
  } finally {
    await close();
  }
});

test("changeWaidcupDesk: bezahlt samt automatischem Check-in zusammen zurück", async () => {
  const { db, close } = await openTestDb();
  try {
    await setWaidcupPayment(db, TID, KEY, "paid", AT);
    await setWaidcupCheckin(db, TID, KEY, DAY, true, AT);
    const ok = await changeWaidcupDesk(db, TID, KEY, DAY, { status: "paid", present: true }, { status: "open", present: false }, AT);
    assert.equal(ok, true);
    assert.deepEqual(await state(db), { status: "open", present: false });
  } finally {
    await close();
  }
});

const open = { status: "open", present: false } as const;
const paid = { status: "paid", present: true } as const;

test("Zwei Geräte: veraltete Zahlung oder Anwesenheit wird nicht als eigene Änderung bestätigt", async (t) => {
  const { db, close } = await openTestDb();
  t.after(close);
  assert.equal(await changeWaidcupDesk(db, TID, KEY, DAY, open, paid, AT), true);
  assert.equal(await changeWaidcupDesk(db, TID, KEY, DAY, open, paid, AT), false);
  assert.equal(await changeWaidcupDesk(db, TID, KEY, DAY, open, { ...open, present: true }, AT), false);
  assert.equal(await changeWaidcupDesk(db, TID, KEY, DAY, paid, paid, AT), false);
  assert.deepEqual(await state(db), paid);
});

test("Gleichzeitige Stornierung und Rücknahme: genau ein Schreibvorgang gewinnt", async (t) => {
  const { db, close } = await openTestDb(2);
  t.after(close);
  const cancelled = { status: "cancelled", present: true } as const;
  await changeWaidcupDesk(db, TID, KEY, DAY, open, paid, AT);
  const [cancel, undo] = await Promise.all([
    changeWaidcupDesk(db, TID, KEY, DAY, paid, cancelled, AT),
    changeWaidcupDesk(db, TID, KEY, DAY, paid, open, AT),
  ]);
  assert.notEqual(cancel, undo);
  assert.deepEqual(await state(db), cancel ? cancelled : open);
});
