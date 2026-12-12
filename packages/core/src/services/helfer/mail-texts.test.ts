// Mail texts per language (no database): every kind renders in de/en/fr/it with the language's date,
// time and <html lang>; anything that is not one of the four languages is German.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Language } from "@tcw/shared";
import * as texts from "./mail-texts.js";

const LANGS: Language[] = ["de", "en", "fr", "it"];
const TO = "lea@example.test";
const LINK = "https://helfer.test/link/manage#t";

function sample(lang: Language): texts.Assignment {
  return { event: "Opening", date: texts.dateText(lang, "2027-04-17"), what: texts.shiftText(lang, { label: "Bar", starts: "09:00:00", ends: "12:00:00" }, "Grill") };
}

test("dates and times as each language writes them", () => {
  assert.deepEqual(LANGS.map((l) => texts.dateText(l, "2027-04-17")),
    ["Samstag, 17. April 2027", "Saturday, 17 April 2027", "samedi 17 avril 2027", "sabato 17 aprile 2027"]);
  assert.deepEqual(LANGS.map((l) => texts.dateText(l, "2027-05-01")), ["Samstag, 1. Mai 2027", "Saturday, 1 May 2027", "samedi 1er mai 2027", "sabato 1º maggio 2027"]);
  assert.deepEqual(LANGS.map((l) => texts.shiftText(l, { label: "Bar", starts: "09:00:00", ends: "12:00:00" }, "Grill")),
    ["Bar, 09:00–12:00, Aufgabe: Grill", "Bar, 9:00 AM–12:00 PM, task: Grill", "Bar, 09h00–12h00, tâche\u00A0: Grill", "Bar, ore 09:00–12:00, compito: Grill"]);
  assert.deepEqual(LANGS.map((l) => texts.reportedText(l, [])),
    ["Ganzer Tag, die Einteilung folgt", "Whole day, shift details to follow", "Toute la journée, la répartition suivra", "Tutto il giorno, i turni seguiranno"]);
});

test("every mail kind renders in every language, with <html lang> and no German left outside admin data", () => {
  for (const lang of LANGS) {
    const a = sample(lang);
    const mails = [
      texts.signupConfirmation(lang, TO, "Lea", a, false, LINK, LINK, { label: "Lea M.", myUrl: "https://helfer.test/einsaetze" }),
      texts.signupConfirmation(lang, TO, "Lea", a, true, LINK, LINK, { label: "Lea M.", myUrl: "https://helfer.test/einsaetze" }),
      texts.reminder(lang, TO, "Lea", [{ assignment: a, manage: LINK }, { assignment: a, manage: LINK }]),
      texts.promoted(lang, TO, "Lea", a, LINK, "https://helfer.test/einsaetze"),
      texts.assignment(lang, TO, "Lea", a, LINK, "https://helfer.test/einsaetze"),
      texts.assignmentChange(lang, TO, "Lea", a, true, LINK, "https://helfer.test/einsaetze"),
      texts.assignmentChange(lang, TO, "Lea", a, false, LINK, "https://helfer.test/einsaetze"),
      texts.cancelled(lang, TO, "Lea", a), texts.verifyDevice(lang, TO, "Lea M.", LINK), texts.guestVerify(lang, TO, a, LINK),
      texts.guestVerify(lang, TO, null, LINK), texts.recovery(lang, TO, a, LINK), texts.addEmail(lang, TO, LINK),
    ];
    for (const mail of mails) {
      assert.ok(mail.html.startsWith(`<!doctype html><html lang="${lang}">`), `${lang}: ${mail.subject}`);
      assert.ok(mail.text.endsWith("TC Waidberg"));
      if (lang !== "de") assert.ok(!/Anmeldung|Einsatz|abmelden|Hallo|Gerät|Adresse /.test(mail.text), `${lang} has German: ${mail.text}`);
    }
  }
});

test("subjects per language", () => {
  assert.deepEqual(LANGS.map((l) => texts.signupConfirmation(l, TO, "Lea", sample(l), false, LINK, LINK, { label: "Lea M." }).subject), [
    "Angemeldet: Opening, Samstag, 17. April 2027 (Lea M.)",
    "Signed up: Opening, Saturday, 17 April 2027 (Lea M.)",
    "Inscription confirmée\u00A0: Opening, samedi 17 avril 2027 (Lea M.)",
    "Iscrizione confermata: Opening, sabato 17 aprile 2027 (Lea M.)",
  ]);
  assert.ok(texts.verifyDevice("fr", TO, "Lea M.", LINK).text.includes(`Confirmer l’appareil\u00A0:\n${LINK}`), "French link label with a space before the colon");
  assert.deepEqual(LANGS.map((l) => texts.verifyDevice(l, TO, "Lea M.", LINK).subject), [
    "Gerät bestätigen (Lea M.)", "Confirm your device (Lea M.)", "Confirmer ton appareil (Lea M.)", "Conferma il dispositivo (Lea M.)",
  ]);
});

test("mailLanguage: only de, en, fr, it; anything else is German", () => {
  assert.deepEqual(["de", "en", "fr", "it"].map(texts.mailLanguage), ["de", "en", "fr", "it"]);
  for (const bad of ["xx", "EN", "en-GB", "", null, undefined, 3, ["en"], { toString: () => "en" }]) assert.equal(texts.mailLanguage(bad), "de");
});

test("the admin login link stays German", () => {
  assert.ok(texts.adminMagicLink(TO, LINK).html.includes('<html lang="de">'));
});
