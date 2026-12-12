import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../db/test-db.js";
import { readPresentPersonKeys, setWaidcupCheckin } from "./waidcup-checkin-service.js";
import { revertWaidcupDesk, setWaidcupPayment } from "./waidcup-payments-service.js";

const TID = 4711;
const DAY = "2027-07-16";
const AT = "2027-07-16T09:00:00.000Z";
const KEY = "anna muster";

async function state(db: Awaited<ReturnType<typeof openTestDb>>["db"]) {
  const row = await db.selectFrom("waidcup_payments").select("status").where("tournament_id", "=", TID).where("person_key", "=", KEY).executeTakeFirst();
  return { status: row?.status ?? "open", present: (await readPresentPersonKeys(db, TID, DAY)).has(KEY) };
}

test("revertWaidcupDesk: setzt Anwesenheit zurück, wenn der Stand noch stimmt", async () => {
  const { db, close } = await openTestDb();
  try {
    await setWaidcupCheckin(db, TID, KEY, DAY, true, AT);
    const ok = await revertWaidcupDesk(db, TID, KEY, DAY, { status: "open", present: true }, { status: "open", present: false }, AT);
    assert.equal(ok, true);
    assert.deepEqual(await state(db), { status: "open", present: false });
  } finally {
    await close();
  }
});

// Review 6bbe379, Befund 2: anwesend markiert, danach bezahlt, dann das alte „Anwesend · Rückgängig".
test("revertWaidcupDesk: eine spätere Zahlung bleibt bezahlt, nichts wird geschrieben", async () => {
  const { db, close } = await openTestDb();
  try {
    await setWaidcupCheckin(db, TID, KEY, DAY, true, AT);
    await setWaidcupPayment(db, TID, KEY, "paid", AT);
    const ok = await revertWaidcupDesk(db, TID, KEY, DAY, { status: "open", present: true }, { status: "open", present: false }, AT);
    assert.equal(ok, false);
    assert.deepEqual(await state(db), { status: "paid", present: true });
  } finally {
    await close();
  }
});

test("revertWaidcupDesk: bezahlt samt automatischem Check-in zusammen zurück", async () => {
  const { db, close } = await openTestDb();
  try {
    await setWaidcupPayment(db, TID, KEY, "paid", AT);
    await setWaidcupCheckin(db, TID, KEY, DAY, true, AT);
    const ok = await revertWaidcupDesk(db, TID, KEY, DAY, { status: "paid", present: true }, { status: "open", present: false }, AT);
    assert.equal(ok, true);
    assert.deepEqual(await state(db), { status: "open", present: false });
  } finally {
    await close();
  }
});
